from cobra import assistant, conversations, voice
from cobra.http import Request, Response, Router
from cobra.sessions import require_user

handler = Router()


@handler.route("GET", "/api/assistant/hints")
def hints(request: Request) -> Response:
    return Response(body=assistant.hints(require_user(request).id))


@handler.route("POST", "/api/assistant")
def ask(request: Request) -> Response:
    return Response(body=assistant.chat(require_user(request), request.json()))


@handler.route("POST", "/api/assistant/voice")
def speak(request: Request) -> Response:
    require_user(request)
    audio = voice.speak(request.json().get("text"))
    return Response(body=audio, headers={"content-type": "audio/mpeg"})


@handler.route("GET", "/api/assistant/conversations")
def all_conversations(request: Request) -> Response:
    return Response(body=conversations.all_of(require_user(request).id))


@handler.route("GET", "/api/assistant/conversations/{conversation_id}")
def conversation(request: Request, conversation_id: str) -> Response:
    return Response(body=conversations.get(require_user(request).id, conversation_id))


@handler.route("DELETE", "/api/assistant/conversations/{conversation_id}")
def remove(request: Request, conversation_id: str) -> Response:
    conversations.remove(require_user(request).id, conversation_id)
    return Response(204)


@handler.route("DELETE", "/api/assistant/conversations")
def remove_all(request: Request) -> Response:
    conversations.remove_all(require_user(request).id)
    return Response(204)
