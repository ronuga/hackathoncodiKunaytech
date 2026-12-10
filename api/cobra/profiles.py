import base64
import binascii
import re
import secrets
from dataclasses import dataclass
from typing import Any

from boto3.dynamodb.conditions import Attr

from cobra import store
from cobra.http import HttpError
from cobra.sessions import SessionUser
from cobra.store import Item, now_ms

PERSONAL = "personal"
MAX_BUSINESSES = 10
MAX_NAME = 40
MAX_LOGO_BYTES = 64 * 1024
CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
LOGO_PATTERN = re.compile(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)")
NOT_FOUND = "No encontramos ese negosio."
NO_LOGO = "Ese negosio no tiene logo."

Logo = tuple[bytes, str]


@dataclass(frozen=True)
class Access:
    owner_id: str
    business: Item
    role: str = "owner"
    caja: str | None = None

    @property
    def business_id(self) -> str:
        return self.business["id"]

    @property
    def is_owner(self) -> bool:
        return self.role == "owner"

    @property
    def is_manager(self) -> bool:
        return self.role != "cashier"


def find(owner_id: str, business_id: str) -> Item | None:
    return store.get(f"USER#{owner_id}", f"BUSINESS#{business_id}")


def owned(user_id: str) -> list[Access]:
    rows = store.children(f"USER#{user_id}", "BUSINESS#")
    rows.sort(key=lambda row: row["created_at"])
    return [Access(user_id, row) for row in rows]


def joined(user_id: str) -> list[Access]:
    members = store.children(f"USER#{user_id}", "MEMBER#")
    members.sort(key=lambda member: member["created_at"])
    found = ((member, find(member["owner_id"], member["business_id"])) for member in members)
    return [
        Access(member["owner_id"], business, member["role"], member["caja"])
        for member, business in found
        if business
    ]


def all_of(user_id: str) -> list[Access]:
    return owned(user_id) + joined(user_id)


def access(user_id: str, business_id: str) -> Access | None:
    business = find(user_id, business_id)
    if business:
        return Access(user_id, business)
    member = store.get(f"USER#{user_id}", f"MEMBER#{business_id}")
    business = find(member["owner_id"], business_id) if member else None
    if not member or not business:
        return None
    return Access(member["owner_id"], business, member["role"], member["caja"])


def require(user_id: str, business_id: object) -> Access:
    if not isinstance(business_id, str) or not business_id:
        raise HttpError(400, "Falta el negosio.")
    found = access(user_id, business_id)
    if not found:
        raise HttpError(403, "No tienes acseso a este negosio.")
    return found


def require_manager(user_id: str, business_id: object, message: str) -> Access:
    found = require(user_id, business_id)
    if not found.is_manager:
        raise HttpError(403, message)
    return found


def settings(user_id: str) -> Item:
    return store.get(f"USER#{user_id}", "SETTINGS") or {}


def save_settings(user_id: str, values: Item) -> None:
    store.update(f"USER#{user_id}", "SETTINGS", values)


def active(user_id: str) -> Access | None:
    profile = settings(user_id).get("active_profile", PERSONAL)
    return None if profile == PERSONAL else access(user_id, profile)


def overview(user: SessionUser) -> dict[str, Any]:
    businesses = all_of(user.id)
    profile = settings(user.id).get("active_profile")
    return {
        "active": profile if any(b.business_id == profile for b in businesses) else PERSONAL,
        "businesses": [view(business) for business in businesses],
        "invitations": invitations(user.email),
    }


def invitations(email: str) -> list[dict[str, Any]]:
    rows = store.children(f"EMAIL#{email.strip().lower()}", "INVITE#")
    rows.sort(key=lambda row: row["created_at"])
    found = ((row, find(row["owner_id"], row["business_id"])) for row in rows)
    return [
        {
            "id": row["id"],
            "business": {"id": business["id"], "name": business["name"], "logoUrl": None},
            "role": row["role"],
            "caja": row["caja"],
            "invitedBy": business.get("owner_name", "El dueño"),
            "createdAt": row["created_at"],
        }
        for row, business in found
        if business and row["kind"] == "invite"
    ]


def set_active(user: SessionUser, profile: object) -> dict[str, Any]:
    if not isinstance(profile, str) or not profile:
        raise HttpError(400, "Elije un perfil.")
    if profile != PERSONAL and not access(user.id, profile):
        raise HttpError(404, NOT_FOUND)
    save_settings(user.id, {"active_profile": profile})
    return overview(user)


def create(user: SessionUser, body: dict[str, Any]) -> dict[str, Any]:
    name = _parse_name(body.get("name"))
    logo = _parse_logo(body.get("logo"))
    if len(owned(user.id)) >= MAX_BUSINESSES:
        raise HttpError(409, f"Puedes tener asta {MAX_BUSINESSES} negosios.")
    now = now_ms()
    business_id = secrets.token_urlsafe(9)
    business = {
        "pk": f"USER#{user.id}",
        "sk": f"BUSINESS#{business_id}",
        "id": business_id,
        "name": name,
        "has_logo": logo is not None,
        "code": reserve_code(user.id, business_id),
        "owner_name": user.name,
        "owner_email": user.email.strip().lower(),
        "created_at": now,
        "updated_at": now,
    }
    _save_logo(user.id, business_id, logo)
    store.put(business)
    return view(Access(user.id, business))


def update(user_id: str, business_id: str, body: dict[str, Any]) -> dict[str, Any]:
    found = access(user_id, business_id)
    if not found or not found.is_manager:
        raise HttpError(404, NOT_FOUND)
    values: Item = {"updated_at": now_ms()}
    if "name" in body:
        values["name"] = _parse_name(body["name"])
    if "logo" in body:
        logo = _parse_logo(body["logo"])
        _save_logo(found.owner_id, business_id, logo)
        values["has_logo"] = logo is not None
    updated = save(found, values)
    return view(Access(found.owner_id, updated, found.role, found.caja))


def save(found: Access, values: Item) -> Item:
    updated = store.update(
        f"USER#{found.owner_id}",
        f"BUSINESS#{found.business_id}",
        values,
        condition=Attr("pk").exists(),
    )
    if not updated:
        raise HttpError(404, NOT_FOUND)
    return updated


def remove(user_id: str, business_id: str) -> None:
    business = find(user_id, business_id)
    if not business:
        raise HttpError(404, NOT_FOUND)
    store.delete_together(
        [
            (f"USER#{user_id}", f"BUSINESS#{business_id}"),
            (f"USER#{user_id}", f"LOGO#{business_id}"),
            (f"CODE#{business['code']}", "BUSINESS"),
            *team_keys(business_id),
        ]
    )


def team_keys(business_id: str) -> list[tuple[str, str]]:
    pk = f"BUSINESS#{business_id}"
    keys = []
    for member in store.children(pk, "MEMBER#"):
        keys += [(pk, member["sk"]), (f"USER#{member['user_id']}", f"MEMBER#{business_id}")]
    for invite in store.children(pk, "INVITE#"):
        keys += [(pk, invite["sk"]), (f"EMAIL#{invite['email']}", f"INVITE#{business_id}")]
    return keys


def logo(user_id: str, business_id: str) -> Logo:
    found = access(user_id, business_id)
    if not found:
        raise HttpError(404, NO_LOGO)
    return logo_of(found.owner_id, business_id)


def logo_of(owner_id: str, business_id: str) -> Logo:
    row = store.get(f"USER#{owner_id}", f"LOGO#{business_id}")
    if not row:
        raise HttpError(404, NO_LOGO)
    return row["content"], row["content_type"]


def view(found: Access) -> dict[str, Any]:
    business = found.business
    logo_url = f"/api/profiles/businesses/{business['id']}/logo?v={business['updated_at']}"
    return {
        "id": business["id"],
        "name": business["name"],
        "logo": "image" if business["has_logo"] else "dots",
        "logoUrl": logo_url if business["has_logo"] else None,
        "createdAt": business["created_at"],
        "role": found.role,
        "code": business["code"] if found.is_manager else None,
        "caja": found.caja,
    }


def reserve_code(owner_id: str, business_id: str) -> str:
    code = _new_code()
    while not store.put_new(
        {
            "pk": f"CODE#{code}",
            "sk": "BUSINESS",
            "owner_id": owner_id,
            "business_id": business_id,
        }
    ):
        code = _new_code()
    return code


def _new_code() -> str:
    return "NEG-" + "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))


def _save_logo(user_id: str, business_id: str, logo: Logo | None) -> None:
    if not logo:
        store.delete(f"USER#{user_id}", f"LOGO#{business_id}")
        return
    content, content_type = logo
    store.put(
        {
            "pk": f"USER#{user_id}",
            "sk": f"LOGO#{business_id}",
            "content": content,
            "content_type": content_type,
        }
    )


def _parse_name(value: object) -> str:
    name = " ".join(value.split()) if isinstance(value, str) else ""
    if not 2 <= len(name) <= MAX_NAME:
        raise HttpError(400, f"El nonbre debe tener de 2 a {MAX_NAME} carateres.")
    return name


def _parse_logo(value: object) -> Logo | None:
    if value is None:
        return None
    match = LOGO_PATTERN.fullmatch(value) if isinstance(value, str) else None
    try:
        content = base64.b64decode(match[2], validate=True) if match else b""
    except binascii.Error:
        content = b""
    if not match or _image_type(content) != match[1]:
        raise HttpError(400, "El logo debe ser una imajen PNG, JPG o WebP.")
    if len(content) > MAX_LOGO_BYTES:
        raise HttpError(400, "El logo es muy pezado. Usa una imagen mas chica.")
    return content, match[1]


def _image_type(content: bytes) -> str | None:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    return None
