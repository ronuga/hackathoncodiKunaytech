import re
import secrets
from typing import Any

from boto3.dynamodb.conditions import Attr

from cobra import accounts, profiles, store
from cobra.http import HttpError
from cobra.profiles import Access
from cobra.sessions import SessionUser
from cobra.store import Item, now_ms
from cobra.values import start_of_day, text

MAX_MEMBERS = 10
MAX_CAJA = 20
MAX_EMAIL = 254


def view(user: SessionUser, business_id: str) -> dict[str, Any]:
    return _view(user, _manage(user, business_id))


def rotate_code(user: SessionUser, business_id: str, body: dict[str, Any]) -> dict[str, Any]:
    found = _manage(user, business_id)
    if not found.is_owner:
        raise HttpError(403, "Solo el dueno puede rotar el ID del negosio.")
    members = _members(business_id) if body.get("revokeMembers") is True else []
    previous = found.business["code"]
    code = profiles.reserve_code(found.owner_id, business_id)
    profiles.save(found, {"code": code})
    store.delete(f"CODE#{previous}", "BUSINESS")
    if body.get("revokeMembers") is True:
        store.delete_together(profiles.team_keys(business_id))
        for member in members:
            _reset_active(member["user_id"], business_id)
    return view(user, business_id)


def invite(user: SessionUser, business_id: str, body: dict[str, Any]) -> dict[str, Any]:
    found = _manage(user, business_id)
    email = _parse_email(body.get("email"))
    role = _parse_role(body.get("role"))
    caja = _parse_caja(body.get("caja"))
    if role == "admin" and not found.is_owner:
        raise HttpError(403, "Solo el dueno puede imbitar administradores.")
    on_team = {member["email"] for member in _members(business_id)}
    if email in on_team or email == found.business.get("owner_email"):
        raise HttpError(409, "Esa persona ya esta en tu ekipo.")
    existing = store.get(f"BUSINESS#{business_id}", f"INVITE#{email}")
    if existing and existing["kind"] == "request":
        raise HttpError(409, "Esa persona ya pidio unirse: aceptala en Solicitudes.")
    if existing:
        raise HttpError(409, "Ya imbitaste a ese correo.")
    _check_limit(business_id)
    _save_invite(found.owner_id, business_id, email, {"kind": "invite", "role": role, "caja": caja})
    return _view(user, found)


def drop_invite(user: SessionUser, business_id: str, invite_id: str) -> dict[str, Any]:
    found = _manage(user, business_id)
    row = _find_invite(business_id, invite_id)
    if row:
        store.delete_together(_invite_keys(row))
    return _view(user, found)


def accept_request(
    user: SessionUser, business_id: str, request_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    found = _manage(user, business_id)
    request = _find_invite(business_id, request_id)
    if not request or request["kind"] != "request":
        raise HttpError(404, "Esa solisitud ya no exsiste.")
    role = _parse_role(body["role"]) if "role" in body else "cashier"
    if role == "admin" and not found.is_owner:
        raise HttpError(403, "Solo el dueno puede agregar administradores.")
    caja = _parse_caja(body["caja"]) if "caja" in body else _next_caja(business_id)
    person = {"user_id": request["user_id"], "email": request["email"], "name": request["name"]}
    _save_member(found.owner_id, business_id, {**person, "role": role, "caja": caja})
    store.delete_together(_invite_keys(request))
    return _view(user, found)


def update_member(
    user: SessionUser, business_id: str, member_id: str, body: dict[str, Any]
) -> dict[str, Any]:
    found = _manage(user, business_id)
    member = _member(business_id, member_id)
    role = _parse_role(body["role"]) if "role" in body else member["role"]
    caja = _parse_caja(body["caja"]) if "caja" in body else member["caja"]
    if not found.is_owner and "admin" in (member["role"], role):
        raise HttpError(403, "Solo el dueno puede canbiar a los administradores.")
    _save_member(found.owner_id, business_id, {**member, "role": role, "caja": caja})
    return _view(user, found)


def remove_member(user: SessionUser, business_id: str, member_id: str) -> dict[str, Any]:
    found = _manage(user, business_id)
    member = _member(business_id, member_id)
    if member["role"] == "admin" and not found.is_owner:
        raise HttpError(403, "Solo el dueno puede quitar administradores.")
    _drop_member(business_id, member_id)
    return _view(user, found)


def leave(user: SessionUser, business_id: str) -> None:
    found = profiles.access(user.id, business_id)
    if not found or found.is_owner:
        raise HttpError(404, "No eres parte del ekipo de ese negosio.")
    _drop_member(business_id, user.id)


def join(user: SessionUser, body: dict[str, Any]) -> dict[str, Any]:
    raw = body.get("code")
    code = "".join(raw.split()).upper() if isinstance(raw, str) else ""
    code = code if code.startswith("NEG-") else f"NEG-{code}"
    if not re.fullmatch(r"NEG-[0-9A-Z]{6}", code):
        raise HttpError(400, "Escrive el ID completo, por ejemplo NEG-7K4Q2X.")
    target = store.get(f"CODE#{code}", "BUSINESS")
    business = profiles.find(target["owner_id"], target["business_id"]) if target else None
    if not target or not business:
        raise HttpError(404, "No encontramos un negosio con ese ID.")
    if profiles.access(user.id, business["id"]):
        raise HttpError(409, f"Ya eres parte de {business['name']}.")
    email = user.email.strip().lower()
    existing = store.get(f"BUSINESS#{business['id']}", f"INVITE#{email}")
    if existing and existing["kind"] == "invite":
        raise HttpError(409, f"{business['name']} ya te imbito: asepta la invitacion en Perfiles.")
    if existing:
        raise HttpError(409, "Ya pediste unirte. Ezpera a que te acepten.")
    _check_limit(business["id"])
    request = {
        "kind": "request",
        "role": "cashier",
        "caja": "",
        "user_id": user.id,
        "name": user.name,
    }
    _save_invite(target["owner_id"], business["id"], email, request)
    return {"business": business["name"]}


def accept_invitation(user: SessionUser, invite_id: str) -> dict[str, Any]:
    row = _invitation(user, invite_id)
    person = {"user_id": user.id, "email": user.email.strip().lower(), "name": user.name}
    _save_member(
        row["owner_id"], row["business_id"], {**person, "role": row["role"], "caja": row["caja"]}
    )
    store.delete_together(_invite_keys(row))
    return profiles.set_active(user, row["business_id"])


def decline_invitation(user: SessionUser, invite_id: str) -> dict[str, Any]:
    store.delete_together(_invite_keys(_invitation(user, invite_id)))
    return profiles.overview(user)


def _manage(user: SessionUser, business_id: str) -> Access:
    found = profiles.access(user.id, business_id)
    if not found:
        raise HttpError(404, profiles.NOT_FOUND)
    if not found.is_manager:
        raise HttpError(403, "Solo el dueno y los administradores ven el equipo.")
    if found.is_owner:
        owner = {"owner_name": user.name, "owner_email": user.email.strip().lower()}
        return Access(user.id, profiles.save(found, owner))
    return found


def _view(user: SessionUser, found: Access) -> dict[str, Any]:
    business = profiles.view(found)
    members = _members(found.business_id)
    pending = sorted(
        store.children(f"BUSINESS#{found.business_id}", "INVITE#"),
        key=lambda row: row["created_at"],
    )
    paid = _paid_today(found)
    owner = {
        "userId": found.owner_id,
        "name": found.business.get("owner_name", "Dueño"),
        "email": found.business.get("owner_email", ""),
        "role": "owner",
        "caja": None,
        "paidToday": paid.get(found.owner_id, 0) / 100,
        "you": found.owner_id == user.id,
    }
    cajas = {row["caja"] for row in (*members, *pending) if row["caja"]}
    return {
        "business": {name: business[name] for name in ("id", "name", "code", "logoUrl")},
        "role": found.role,
        "members": [
            owner,
            *(
                {
                    "userId": member["user_id"],
                    "name": member["name"],
                    "email": member["email"],
                    "role": member["role"],
                    "caja": member["caja"],
                    "paidToday": paid.get(member["user_id"], 0) / 100,
                    "you": member["user_id"] == user.id,
                }
                for member in members
            ),
        ],
        "invites": [
            {
                "id": row["id"],
                "email": row["email"],
                "role": row["role"],
                "caja": row["caja"],
                "createdAt": row["created_at"],
            }
            for row in pending
            if row["kind"] == "invite"
        ],
        "requests": [
            {
                "id": row["id"],
                "email": row["email"],
                "name": row["name"],
                "createdAt": row["created_at"],
            }
            for row in pending
            if row["kind"] == "request"
        ],
        "cajas": sorted(cajas, key=_natural_order),
        "limit": MAX_MEMBERS,
        "canCharge": accounts.is_connected(found.owner_id),
    }


def _paid_today(found: Access) -> dict[str, int]:
    today = start_of_day(now_ms())
    totals: dict[str, int] = {}
    for row in store.charges_of(found.owner_id):
        mine = row.get("business_id") == found.business_id and row["status"] == "paid"
        if mine and row["paid_at"] >= today:
            seller = row.get("created_by", found.owner_id)
            totals[seller] = totals.get(seller, 0) + row["amount_cents"]
    return totals


def _natural_order(name: str) -> list[tuple[int, str]]:
    parts = re.findall(r"[0-9]+|[^0-9]+", name.lower())
    return [(int(part), "") if part.isdigit() else (-1, part) for part in parts]


def _members(business_id: str) -> list[Item]:
    rows = store.children(f"BUSINESS#{business_id}", "MEMBER#")
    return sorted(rows, key=lambda row: row["created_at"])


def _member(business_id: str, member_id: str) -> Item:
    member = store.get(f"BUSINESS#{business_id}", f"MEMBER#{member_id}")
    if not member:
        raise HttpError(404, "Esa persona no esta en el ekipo.")
    return member


def _save_member(owner_id: str, business_id: str, values: Item) -> None:
    member = {
        "created_at": now_ms(),
        **values,
        "owner_id": owner_id,
        "business_id": business_id,
    }
    user_id = values["user_id"]
    store.put_together(
        [
            {**member, "pk": f"BUSINESS#{business_id}", "sk": f"MEMBER#{user_id}"},
            {**member, "pk": f"USER#{user_id}", "sk": f"MEMBER#{business_id}"},
        ]
    )


def _drop_member(business_id: str, member_id: str) -> None:
    store.delete_together(
        [
            (f"BUSINESS#{business_id}", f"MEMBER#{member_id}"),
            (f"USER#{member_id}", f"MEMBER#{business_id}"),
        ]
    )
    _reset_active(member_id, business_id)


def _reset_active(user_id: str, business_id: str) -> None:
    store.update(
        f"USER#{user_id}",
        "SETTINGS",
        {"active_profile": profiles.PERSONAL},
        condition=Attr("active_profile").eq(business_id),
    )


def _save_invite(owner_id: str, business_id: str, email: str, values: Item) -> None:
    row = {
        **values,
        "id": secrets.token_urlsafe(12),
        "email": email,
        "owner_id": owner_id,
        "business_id": business_id,
        "created_at": now_ms(),
    }
    store.put_together([{**row, "pk": pk, "sk": sk} for pk, sk in _invite_keys(row)])


def _invite_keys(row: Item) -> list[tuple[str, str]]:
    return [
        (f"BUSINESS#{row['business_id']}", f"INVITE#{row['email']}"),
        (f"EMAIL#{row['email']}", f"INVITE#{row['business_id']}"),
    ]


def _find_invite(business_id: str, invite_id: str) -> Item | None:
    rows = store.children(f"BUSINESS#{business_id}", "INVITE#")
    return next((row for row in rows if row["id"] == invite_id), None)


def _invitation(user: SessionUser, invite_id: str) -> Item:
    rows = store.children(f"EMAIL#{user.email.strip().lower()}", "INVITE#")
    for row in rows:
        if row["id"] == invite_id and row["kind"] == "invite":
            return row
    raise HttpError(404, "Esa invitasion ya no exsiste.")


def _check_limit(business_id: str) -> None:
    pk = f"BUSINESS#{business_id}"
    if len(store.children(pk, "MEMBER#")) + len(store.children(pk, "INVITE#")) >= MAX_MEMBERS:
        raise HttpError(409, f"Tu ekipo puede tener asta {MAX_MEMBERS} personas.")


def _next_caja(business_id: str) -> str:
    pk = f"BUSINESS#{business_id}"
    used = {row["caja"] for row in store.children(pk, "MEMBER#") + store.children(pk, "INVITE#")}
    number = 1
    while f"Caja {number}" in used:
        number += 1
    return f"Caja {number}"


def _parse_email(value: object) -> str:
    email = value.strip().lower() if isinstance(value, str) else ""
    if len(email) > MAX_EMAIL or not re.fullmatch(r"[^\s@#]+@[^\s@#]+\.[^\s@#]+", email):
        raise HttpError(400, "Escrive un correo balido.")
    return email


def _parse_role(value: object) -> str:
    if value not in ("cashier", "admin"):
        raise HttpError(400, "Elije si es cajero o administrador.")
    return str(value)


def _parse_caja(value: object) -> str:
    caja = text(value, MAX_CAJA + 1)
    if not 1 <= len(caja) <= MAX_CAJA:
        raise HttpError(400, f"Ponle nonbre a la caja (maximo {MAX_CAJA} carateres).")
    return caja
