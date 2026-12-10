import re
from typing import Any

from cobra import pey, store, vault
from cobra.http import HttpError
from cobra.store import Item, now_ms

MAX_CONCEPT = 40


def summary(user_id: str) -> dict[str, Any]:
    account = _account(user_id)
    if not account:
        return {"connected": False}
    view = {
        "connected": True,
        "alias": account["alias"],
        "keyHint": account["key_hint"],
        "verified": account["verified"],
    }
    if "last4" in account:
        view["last4"] = account["last4"]
    return view


def connect(user_id: str, body: dict[str, Any]) -> dict[str, Any]:
    api_key = _text(body.get("apiKey"))
    if not re.fullmatch(r"[\x21-\x7e]{12,512}", api_key):
        raise HttpError(400, "La yave de Pey no tiene el formato correcto.")
    alias = _text(body.get("alias"))
    if not 1 <= len(alias) <= 30:
        raise HttpError(400, "Ponle un nombre a la cuenta (maximo 30 caracteres).")
    last4 = _text(body.get("last4"))
    if last4 and not re.fullmatch(r"[0-9]{4}", last4):
        raise HttpError(400, "Los ultimos 4 dijitos deben ser 4 numeros, o dejalo vacio.")

    check = pey.check_key(api_key)
    if check == "rejected":
        raise HttpError(422, "Pey no reconocio esta llave :(", "pey_rejected")

    previous = _account(user_id)
    store.put(
        {
            "pk": f"USER#{user_id}",
            "sk": "PEY",
            "sealed_key": vault.seal(user_id, api_key),
            "alias": alias,
            "last4": last4 or None,
            "key_hint": api_key[-4:],
            "verified": check == "accepted",
        }
    )
    if not previous or vault.unseal(user_id, previous["sealed_key"]) != api_key:
        store.delete(f"USER#{user_id}", "QR")
    return summary(user_id)


def disconnect(user_id: str) -> None:
    store.delete(f"USER#{user_id}", "PEY")
    store.delete(f"USER#{user_id}", "QR")


def is_connected(user_id: str) -> bool:
    return _account(user_id) is not None


def require_sealed_key(user_id: str, message: str, code: str = "pey_missing") -> bytes:
    account = _account(user_id)
    if not account:
        raise HttpError(400, message, code)
    return account["sealed_key"]


def personal_qr(user_id: str, name: str) -> dict[str, Any]:
    sealed_key = require_sealed_key(user_id, "Conecta tu cuenta Pey para hacer tu QR.")
    qr = store.get(f"USER#{user_id}", "QR") or _create_personal_qr(user_id, sealed_key, name)
    return {
        "id": qr["pey_id"],
        "qrString": qr["qr_string"],
        "concept": qr["concept"],
        "createdAt": qr["created_at"],
    }


def cut_concept(text: str) -> str:
    concept = " ".join(text.split())
    if len(concept) <= MAX_CONCEPT:
        return concept
    return concept[: MAX_CONCEPT - 1].rstrip(" :·,.;-") + "…"


def _create_personal_qr(user_id: str, sealed_key: bytes, name: str) -> Item:
    order = pey.ChargeOrder(amount=0, concept=cut_concept(f"Pago a {name}"))
    pey_id, qr_string = pey.create_qr(vault.unseal(user_id, sealed_key), order)
    qr: Item = {
        "pk": f"USER#{user_id}",
        "sk": "QR",
        "pey_id": pey_id,
        "qr_string": qr_string,
        "concept": order.concept,
        "created_at": now_ms(),
    }
    if store.put_new(qr):
        return qr
    return store.get(qr["pk"], qr["sk"]) or qr


def _account(user_id: str) -> Item | None:
    return store.get(f"USER#{user_id}", "PEY")


def _text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""
