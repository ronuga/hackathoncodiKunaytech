import json
import secrets
from typing import Any

from boto3.dynamodb.conditions import Attr

from cobra import store
from cobra.http import HttpError
from cobra.store import Item, now_ms

MAX_CONVERSATIONS = 100
MAX_QUESTIONS = 100
MAX_REPLY_BYTES = 50_000
MAX_TITLE = 60

Reply = dict[str, Any]


def save(user_id: str, conversation_id: object, question: str, reply: Reply) -> str:
    now = now_ms()
    if isinstance(conversation_id, str):
        number = _next_number(user_id, conversation_id, now)
        if number:
            store.put(_message(user_id, conversation_id, number, question, reply, now))
            return conversation_id
    return _start(user_id, question, reply, now)


def all_of(user_id: str) -> dict[str, Any]:
    return {
        "conversations": [
            {
                "id": row["id"],
                "title": row["title"],
                "updatedAt": row["updated_at"],
                "questions": row["questions"],
            }
            for row in _rows(user_id)
        ]
    }


def get(user_id: str, conversation_id: str) -> dict[str, Any]:
    row = _existing(user_id, conversation_id)
    messages: list[dict[str, Any]] = []
    for message in store.children(f"USER#{user_id}", f"MESSAGE#{conversation_id}#"):
        reply = json.loads(message["reply"])
        at = message["at"]
        messages.append({"from": "me", "text": message["question"], "at": at})
        messages.append({"from": "cobra", "text": reply["text"], "reply": reply, "at": at})
    return {
        "id": row["id"],
        "title": row["title"],
        "updatedAt": row["updated_at"],
        "messages": messages,
    }


def remove(user_id: str, conversation_id: str) -> None:
    _delete([_existing(user_id, conversation_id)])


def remove_all(user_id: str) -> None:
    _delete(_rows(user_id))


def _start(user_id: str, question: str, reply: Reply, now: int) -> str:
    conversation_id = secrets.token_urlsafe(12)
    conversation = {
        "pk": f"USER#{user_id}",
        "sk": f"CONVERSATION#{conversation_id}",
        "id": conversation_id,
        "title": _title(question),
        "questions": 1,
        "updated_at": now,
    }
    store.put_together([conversation, _message(user_id, conversation_id, 1, question, reply, now)])
    _delete(_rows(user_id)[MAX_CONVERSATIONS:])
    return conversation_id


def _next_number(user_id: str, conversation_id: str, now: int) -> int | None:
    while row := _find(user_id, conversation_id):
        number = row["questions"] + 1
        if number > MAX_QUESTIONS:
            return None
        values = {"questions": number, "updated_at": now}
        unchanged = Attr("questions").eq(row["questions"])
        if store.update(row["pk"], row["sk"], values, condition=unchanged):
            return number
    return None


def _message(
    user_id: str, conversation_id: str, number: int, question: str, reply: Reply, now: int
) -> Item:
    content = json.dumps(reply, ensure_ascii=False, separators=(",", ":"))
    if len(content.encode()) > MAX_REPLY_BYTES:
        content = json.dumps({"text": reply["text"], "business": reply["business"]})
    return {
        "pk": f"USER#{user_id}",
        "sk": _message_key(conversation_id, number),
        "question": question,
        "reply": content,
        "at": now,
    }


def _message_key(conversation_id: str, number: int) -> str:
    return f"MESSAGE#{conversation_id}#{number:04d}"


def _rows(user_id: str) -> list[Item]:
    rows = store.children(f"USER#{user_id}", "CONVERSATION#")
    return sorted(rows, key=lambda row: row["updated_at"], reverse=True)


def _find(user_id: str, conversation_id: str) -> Item | None:
    return store.get(f"USER#{user_id}", f"CONVERSATION#{conversation_id}")


def _existing(user_id: str, conversation_id: str) -> Item:
    row = _find(user_id, conversation_id)
    if not row:
        raise HttpError(404, "No encontramos esa conbersasion.")
    return row


def _delete(rows: list[Item]) -> None:
    keys = [(row["pk"], row["sk"]) for row in rows]
    for row in rows:
        numbers = range(1, row["questions"] + 1)
        keys += [(row["pk"], _message_key(row["id"], number)) for number in numbers]
    store.delete_together(keys)


def _title(question: str) -> str:
    title = " ".join(question.split())
    return title if len(title) <= MAX_TITLE else f"{title[: MAX_TITLE - 3]}…"
