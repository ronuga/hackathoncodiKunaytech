import hashlib
import hmac
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any

from boto3.dynamodb.conditions import Attr

from cobra import accounts, pey, profiles, promotions, store, vault
from cobra.config import customer_url, derived_key
from cobra.http import HttpError, logger
from cobra.profiles import Access
from cobra.sessions import SessionUser, decode, encode
from cobra.store import Item, now_ms
from cobra.values import DAY, MEXICO, MINUTE

MAX_AMOUNT = 999_999.99
MIN_EXPIRATION = 360
MAX_EXPIRATION = 60 * 60 * 24 * 30
PUSH_EXPIRATION = 60 * 60 * 24
CHECK_EVERY = 2500
CURRENT_WINDOW = DAY // 2
VERIFY_WINDOW = 15 * MINUTE
OPENED_EVERY = 10 * MINUTE
EXPIRED_GRACE = 10 * MINUTE
MAX_CHECKS = 20
PAGE_SIZE = 50
MAX_PAGE_SIZE = 100
CUSTOMER_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
STATUSES = ("pending", "paid", "expired", "canceled")
SHARE_KINDS = {"whatsapp", "link_copied", "qr_image", "customer_screen", "phone_qr", "tutorial"}
NOT_FOUND = "No encontramos ese covro."


@dataclass(frozen=True)
class NewCharge:
    method: str
    amount_cents: int
    concept: str
    expiration: int
    num_ref: str | None
    phone: str | None

    @classmethod
    def parse(cls, body: dict[str, Any]) -> "NewCharge":
        method = body.get("method", "qr")
        if method not in ("qr", "push", "link"):
            raise HttpError(400, "Elije como cobrar: QR, a su selular o por WhatsApp.")
        concept = body.get("concept")
        return cls(
            method=method,
            amount_cents=_parse_amount(body.get("amount")),
            concept=accounts.cut_concept(concept if isinstance(concept, str) else ""),
            expiration=_expiration_for(method, _parse_expiration(body.get("expiration"))),
            num_ref=_parse_num_ref(body.get("numRef")),
            phone=None if method == "qr" else _parse_phone(body.get("phone"), method == "push"),
        )


@dataclass(frozen=True)
class PaymentLookup:
    answered: bool
    payment: pey.Payment | None = None


def create(user: SessionUser, body: dict[str, Any]) -> dict[str, Any]:
    charge = NewCharge.parse(body)
    access = profiles.active(user.id)
    deals = []
    if body.get("promotionId") or body.get("code"):
        if not access:
            raise HttpError(
                400, "Las promosiones son de un negosio: cambia a tu negocio para usarlas."
            )
        deals = [promotions.for_amount(access, charge.amount_cents, body)]
        charge = replace(charge, amount_cents=charge.amount_cents - deals[0]["discount_cents"])
    row = _issue(user, charge, access, deals, teach=body.get("teach") is True)
    if isinstance(body.get("replaces"), str):
        row = _replace(user.id, body["replaces"], row)
    return _seller_view(row, _business_of(row))


def regenerate(user: SessionUser, charge_id: str) -> dict[str, Any]:
    old = _refresh_one(_visible(user.id, charge_id))
    if old["status"] == "paid":
        raise HttpError(400, "Este cobro ya esta pagado.")
    if old["status"] == "pending":
        raise HttpError(400, "Este cobro sigue vijente: puedes mostrarlo otra vez.")
    access = profiles.access(user.id, old["business_id"]) if "business_id" in old else None
    if not access and old["user_id"] != user.id:
        raise HttpError(403, "Ya no eres parte del ekipo de ese negosio.")
    charge = NewCharge(
        method=old["method"],
        amount_cents=old["amount_cents"],
        concept=old["concept"],
        expiration=old["expiration"],
        num_ref=old.get("num_ref"),
        phone=old.get("phone"),
    )
    row = _issue(user, charge, access, [])
    _add_event(charge_id, "regenerated", row["id"])
    return _seller_view(row, _business_of(row))


def get(user_id: str, charge_id: str) -> dict[str, Any]:
    row = _refresh_one(_visible(user_id, charge_id))
    return _seller_view(row, _business_of(row))


def detail(user_id: str, charge_id: str) -> dict[str, Any]:
    row = _refresh_one(_visible(user_id, charge_id))
    events = store.children(f"CHARGE#{charge_id}", "EVENT#")
    regenerated = [event["detail"] for event in events if event["kind"] == "regenerated"]
    replaces = {"id": row.get("replaces_id"), "method": row.get("replaces_method")}
    return {
        **_seller_view(row, _business_of(row)),
        "events": [
            {"kind": event["kind"], "detail": event.get("detail"), "at": event["at"]}
            for event in events
        ],
        "replaces": replaces if replaces["id"] else None,
        "followedBy": row.get("replaced_by") or (regenerated[-1] if regenerated else None),
    }


def public(charge_id: str) -> dict[str, Any]:
    row = _refresh_one(_existing(charge_id))
    _note_opened(row)
    return _public_view(row, _business_of(row))


def logo(charge_id: str) -> profiles.Logo:
    row = _existing(charge_id)
    return profiles.logo_of(row["user_id"], row.get("business_id", ""))


def current(user_id: str) -> dict[str, Any] | None:
    recent = visible_to(user_id, now_ms() - CURRENT_WINDOW)
    row = next((row for row in recent if _seller_of(row) == user_id), None)
    if not row or row["status"] == "canceled":
        return None
    row = _refresh_one(row)
    return _public_view(row, _business_of(row))


def cancel(user_id: str, charge_id: str) -> None:
    _visible(user_id, charge_id)
    if _close(charge_id, {"status": "canceled"}):
        _add_event(charge_id, "canceled")


def share(user_id: str, charge_id: str, body: dict[str, Any]) -> None:
    row = _visible(user_id, charge_id)
    kind = body.get("kind")
    if not isinstance(kind, str) or kind not in SHARE_KINDS:
        raise HttpError(400, "No savemos que se iso con el cobro.")
    phone = _parse_phone(body.get("phone"), required=False) if kind == "whatsapp" else None
    if phone and "phone" not in row:
        _update(charge_id, {"phone": phone})
    if kind == "tutorial":
        _update(charge_id, {"taught_at": now_ms()})
    _add_event(charge_id, kind, phone)


def page(user_id: str, query: dict[str, str]) -> dict[str, Any]:
    status = query.get("status") if query.get("status") in STATUSES else None
    size = _page_size(query.get("limit"))
    cursor = _read_cursor(query.get("cursor"))
    rows = _refresh(
        [
            row
            for row in visible_to(user_id)
            if "replaced_by" not in row and _in_profile(row, query.get("profile"))
        ]
    )
    matching = [row for row in rows if not status or row["status"] == status]
    remaining = [row for row in matching if not cursor or _position(row) < cursor]
    items = remaining[:size]
    return {
        "items": _seller_views(items),
        "totals": _totals(rows),
        "total": len(matching),
        "nextCursor": _write_cursor(items[-1]) if len(remaining) > size else None,
    }


def verify(user_id: str, query: dict[str, str]) -> dict[str, Any]:
    try:
        amount_cents = _parse_amount(float(query.get("amount", "")))
    except ValueError:
        amount_cents = _parse_amount(None)
    start, end = _verify_window(query.get("at", "").strip())
    num_ref = query.get("ref", "").strip()
    rows = _refresh(
        [
            row
            for row in visible_to(user_id, since=start - DAY)
            if row["amount_cents"] == amount_cents
            and row["status"] in ("paid", "pending")
            and "replaced_by" not in row
            and _in_profile(row, query.get("business"))
            and (not num_ref or row.get("num_ref") == num_ref)
        ],
        force=True,
    )
    paid = [row for row in rows if row["status"] == "paid" and start <= row["paid_at"] <= end]
    paid.sort(key=lambda row: row["paid_at"], reverse=True)
    pending = [row for row in rows if row["status"] == "pending"]
    return {
        "paid": _seller_views(paid),
        "pending": _seller_views(pending),
        "from": start,
        "to": end,
    }


def auto_tutorial(user_id: str) -> bool:
    return profiles.settings(user_id).get("auto_tutorial", False)


def set_auto_tutorial(user_id: str, value: object) -> bool:
    if not isinstance(value, bool):
        raise HttpError(400, "autoTutorial debe ser si o no.")
    profiles.save_settings(user_id, {"auto_tutorial": value})
    return value


def visible_to(user_id: str, since: int = 0) -> list[Item]:
    rows = store.charges_of(user_id, since)
    teams = profiles.joined(user_id)
    for owner_id in {access.owner_id for access in teams}:
        by_business = {
            access.business_id: access for access in teams if access.owner_id == owner_id
        }
        for row in store.charges_of(owner_id, since):
            access = by_business.get(row.get("business_id", ""))
            if access and (access.is_manager or row.get("created_by") == user_id):
                rows.append(row)
    return sorted(rows, key=_position, reverse=True)


def _issue(
    seller: SessionUser,
    charge: NewCharge,
    access: Access | None,
    deals: list[Item],
    teach: bool = False,
) -> Item:
    business = access.business if access else None
    owner_id = access.owner_id if access else seller.id
    sealed_key = _sealed_key(seller, access)
    api_key = vault.unseal(owner_id, sealed_key)
    charge_id = secrets.token_urlsafe(16)
    request = pey.ChargeOrder(
        amount=charge.amount_cents / 100,
        concept=charge.concept or (business["name"] if business else "Cobro con Cobra"),
        expiration=charge.expiration,
        num_ref=charge.num_ref,
    )
    qr_string = link_url = None
    if charge.method == "qr":
        pey_id, qr_string = pey.create_qr(api_key, request)
    elif charge.method == "push":
        pey_id = pey.send_push(api_key, request, charge.phone or "")
    else:
        pey_id, link_url = pey.create_link(api_key, request, charge_id, _return_url(charge_id))

    now = now_ms()
    row = {
        "pk": f"CHARGE#{charge_id}",
        "sk": "CHARGE",
        "user_pk": f"USER#{owner_id}",
        "user_sk": f"{now:013d}#{charge_id}",
        "id": charge_id,
        "user_id": owner_id,
        "created_by": seller.id,
        "seller": seller.name if owner_id != seller.id else None,
        "caja": access.caja if access else None,
        "method": charge.method,
        "status": "pending",
        "pey_id": pey_id,
        "sealed_key": sealed_key,
        "qr_string": qr_string,
        "link_url": link_url,
        "phone": charge.phone,
        "amount_cents": charge.amount_cents,
        "concept": request.concept,
        "num_ref": charge.num_ref,
        "expiration": charge.expiration,
        "expires_at": now + charge.expiration * 1000 if charge.expiration else None,
        "business_id": business["id"] if business else None,
        "business_name": business["name"] if business else None,
        "promotions": deals or None,
        "checked_at": 0,
        "created_at": now,
        "tutorial_at": now if teach else None,
        "taught_at": now if teach else None,
    }
    store.put(row)
    if business:
        promotions.claim_coupons(business["id"], charge_id, deals)
    _add_event(charge_id, "created", charge.phone if charge.method == "push" else None, now)
    return {name: value for name, value in row.items() if value is not None}


def _sealed_key(seller: SessionUser, access: Access | None) -> bytes:
    if not access or access.is_owner:
        return accounts.require_sealed_key(seller.id, "Conecta tu cuenta Pey para poder covrar.")
    return accounts.require_sealed_key(
        access.owner_id,
        f"El dueno de {access.business['name']} tiene que conectar su cuenta Pey para que "
        "su ekipo pueda cobrar.",
        "team_pey_missing",
    )


def _replace(user_id: str, old_id: str, row: Item) -> Item:
    old = _find(old_id)
    if not old or not _can_see(user_id, old):
        return row
    if not _close(old_id, {"status": "canceled", "replaced_by": row["id"]}):
        return row
    _add_event(old_id, "replaced", row["id"])
    values = {"replaces_id": old_id, "replaces_method": old["method"]}
    return _update(row["id"], values) or row


def _refresh_one(row: Item) -> Item:
    return _refresh([row])[0]


def _refresh(rows: list[Item], force: bool = False) -> list[Item]:
    now = now_ms()
    pending = [row for row in rows if row["status"] == "pending"]
    pending.sort(key=lambda row: not _is_due(row, now))
    claimed = [row for row in pending[:MAX_CHECKS] if _claim_check(row, now, force)]
    if not claimed:
        return rows

    keys = [vault.unseal(row["user_id"], row["sealed_key"]) for row in claimed]
    with ThreadPoolExecutor(max_workers=len(claimed)) as pool:
        lookups = list(pool.map(_look_up, claimed, keys))

    fresh = {}
    for row, lookup in zip(claimed, lookups, strict=True):
        if lookup.payment:
            fresh[row["id"]] = _mark_paid(row, lookup.payment)
        elif _is_due(row, now if lookup.answered else now - EXPIRED_GRACE):
            fresh[row["id"]] = _mark_expired(row)
    return [fresh.get(row["id"], row) for row in rows]


def _claim_check(row: Item, now: int, force: bool) -> bool:
    if not force and now - row["checked_at"] < CHECK_EVERY:
        return False
    untouched = Attr("status").eq("pending") & Attr("checked_at").eq(row["checked_at"])
    return _update(row["id"], {"checked_at": now}, condition=untouched) is not None


def _look_up(row: Item, api_key: str) -> PaymentLookup:
    try:
        return PaymentLookup(True, pey.find_payment(api_key, row["method"], row["pey_id"]))
    except HttpError as error:
        logger.warning("No se pudo rebisar el cobro %s: %s", row["id"], error.message)
        return PaymentLookup(False)


def _mark_paid(row: Item, payment: pey.Payment) -> Item:
    values: Item = {"status": "paid", "paid_at": payment.paid_at}
    if payment.payer:
        values["customer_id"] = _customer_id(row["user_id"], payment.payer.clabe)
        values["bank_code"] = payment.payer.bank_code
    updated = _close(row["id"], values)
    if updated:
        _add_event(row["id"], "paid", at=payment.paid_at)
    return updated or _existing(row["id"])


def _mark_expired(row: Item) -> Item:
    updated = _close(row["id"], {"status": "expired"})
    if updated:
        _add_event(row["id"], "expired", at=row["expires_at"])
    return updated or _existing(row["id"])


def _close(charge_id: str, values: Item) -> Item | None:
    return _update(
        charge_id, values, remove=("sealed_key",), condition=Attr("status").eq("pending")
    )


def _update(charge_id: str, values: Item, **options: Any) -> Item | None:
    return store.update(f"CHARGE#{charge_id}", "CHARGE", values, **options)


def _add_event(charge_id: str, kind: str, detail: str | None = None, at: int | None = None) -> None:
    moment = at or now_ms()
    store.put(
        {
            "pk": f"CHARGE#{charge_id}",
            "sk": f"EVENT#{moment:013d}#{secrets.token_hex(4)}",
            "kind": kind,
            "detail": detail,
            "at": moment,
        }
    )


def _note_opened(row: Item) -> None:
    now = now_ms()
    if row["status"] != "pending" or now - row.get("opened_at", 0) < OPENED_EVERY:
        return
    not_noted = Attr("opened_at").not_exists() | Attr("opened_at").lt(now - OPENED_EVERY)
    if _update(row["id"], {"opened_at": now}, condition=not_noted):
        _add_event(row["id"], "opened", at=now)


def _find(charge_id: str) -> Item | None:
    return store.get(f"CHARGE#{charge_id}", "CHARGE")


def _existing(charge_id: str) -> Item:
    row = _find(charge_id)
    if not row:
        raise HttpError(404, "Este cobro no exsiste.")
    return row


def _visible(user_id: str, charge_id: str) -> Item:
    row = _find(charge_id)
    if not row or not _can_see(user_id, row):
        raise HttpError(404, NOT_FOUND)
    return row


def _can_see(user_id: str, row: Item) -> bool:
    if user_id in (row["user_id"], row.get("created_by")):
        return True
    access = profiles.access(user_id, row["business_id"]) if "business_id" in row else None
    return access is not None and access.is_manager


def _seller_of(row: Item) -> str:
    return row.get("created_by") or row["user_id"]


def _business_of(row: Item) -> Item | None:
    return profiles.find(row["user_id"], row["business_id"]) if "business_id" in row else None


def _customer_id(user_id: str, clabe: str) -> str:
    digest = hmac.new(derived_key("customers"), f"{user_id}:{clabe}".encode(), hashlib.sha256)
    letters = (CUSTOMER_ALPHABET[byte % len(CUSTOMER_ALPHABET)] for byte in digest.digest()[:8])
    return "CL-" + "".join(letters)


def _customer_url(charge_id: str) -> str:
    return f"{customer_url()}/cliente/{charge_id}"


def _return_url(charge_id: str) -> str:
    url = _customer_url(charge_id)
    return url if url.startswith("https://") else "https://pey.mx"


def _public_view(row: Item, business: Item | None) -> dict[str, Any]:
    shown = None
    if "business_id" in row:
        shown = {"name": row["business_name"], "logoUrl": None}
    if business:
        logo_url = f"/api/charges/{row['id']}/logo?v={business['updated_at']}"
        shown = {
            "name": business["name"],
            "logoUrl": logo_url if business["has_logo"] else None,
        }
    return {
        "id": row["id"],
        "method": row["method"],
        "amount": row["amount_cents"] / 100,
        "concept": row["concept"],
        "status": row["status"],
        "expiresAt": row.get("expires_at"),
        "paidAt": row.get("paid_at"),
        "qrString": row.get("qr_string"),
        "business": shown,
        "tutorialAt": row.get("tutorial_at"),
    }


def _seller_view(row: Item, business: Item | None) -> dict[str, Any]:
    phone = row.get("phone")
    return {
        **_public_view(row, business),
        "linkUrl": row.get("link_url"),
        "phoneLast4": phone[-4:] if phone else None,
        "customerUrl": _customer_url(row["id"]),
        "createdAt": row["created_at"],
        "phone": phone,
        "numRef": row.get("num_ref"),
        "expiration": row["expiration"],
        "businessId": row.get("business_id"),
        "customerId": row.get("customer_id"),
        "caja": row.get("caja"),
        "seller": row.get("seller"),
    }


def _seller_views(rows: list[Item]) -> list[dict[str, Any]]:
    keys = {(row["user_id"], row["business_id"]) for row in rows if "business_id" in row}
    businesses = {key: profiles.find(*key) for key in keys}
    return [
        _seller_view(row, businesses.get((row["user_id"], row.get("business_id", ""))))
        for row in rows
    ]


def _totals(rows: list[Item]) -> dict[str, Any]:
    today = datetime.now(MEXICO).replace(hour=0, minute=0, second=0, microsecond=0)
    today_ms = int(today.timestamp() * 1000)
    month_ms = int(today.replace(day=1).timestamp() * 1000)
    paid = [row for row in rows if row["status"] == "paid"]
    taught = [row for row in rows if row.get("taught_at", 0) >= month_ms]
    return {
        "paid": _sum(paid),
        "pending": _sum([row for row in rows if row["status"] == "pending"]),
        "paidToday": _sum([row for row in paid if row["paid_at"] >= today_ms]),
        "learnedThisMonth": len({row.get("phone", row["id"]) for row in taught}),
    }


def _sum(rows: list[Item]) -> float:
    return sum(row["amount_cents"] for row in rows) / 100


def _in_profile(row: Item, profile: str | None) -> bool:
    if not profile:
        return True
    return row.get("business_id", profiles.PERSONAL) == profile


def _is_due(row: Item, now: int) -> bool:
    return "expires_at" in row and now >= row["expires_at"]


def _verify_window(at: str) -> tuple[int, int]:
    now = now_ms()
    if not at:
        return now - DAY, now
    match = re.fullmatch(r"([0-9]{1,2}):([0-9]{2})", at)
    if not match or int(match[1]) > 23 or int(match[2]) > 59:
        raise HttpError(400, "Escrive la ora asi: 19:40.")
    moment = datetime.now(MEXICO).replace(
        hour=int(match[1]), minute=int(match[2]), second=0, microsecond=0
    )
    moment_ms = int(moment.timestamp() * 1000)
    if moment_ms > now + 5 * MINUTE:
        moment_ms -= DAY
    return moment_ms - VERIFY_WINDOW, moment_ms + VERIFY_WINDOW


def _position(row: Item) -> tuple[int, str]:
    return row["created_at"], row["id"]


def _write_cursor(row: Item) -> str:
    return encode(f"{row['created_at']}:{row['id']}".encode())


def _read_cursor(value: str | None) -> tuple[int, str] | None:
    if not value:
        return None
    try:
        created_at, _, charge_id = decode(value).decode().partition(":")
        return int(created_at), charge_id
    except ValueError:
        raise HttpError(400, "Esa pajina ya no exsiste. Vuelve a abrir Movimientos.") from None


def _page_size(value: str | None) -> int:
    if not value or not re.fullmatch(r"[0-9]{1,6}", value):
        return PAGE_SIZE
    return min(MAX_PAGE_SIZE, max(1, int(value)))


def _parse_amount(value: object) -> int:
    if isinstance(value, int | float) and not isinstance(value, bool) and 0 < value <= MAX_AMOUNT:
        cents = round(value * 100)
        if cents > 0 and abs(value * 100 - cents) < 1e-6:
            return cents
    raise HttpError(400, "Escrive un monto entre $0.01 y $999,999.99.")


def _parse_expiration(value: object) -> int:
    if value is None or value == 0:
        return 0
    if isinstance(value, int) and MIN_EXPIRATION <= value <= MAX_EXPIRATION:
        return value
    raise HttpError(400, "El vensimiento debe ser de 6 minutos a 30 dias.")


def _expiration_for(method: str, expiration: int) -> int:
    if method == "link":
        return 0
    return expiration or (PUSH_EXPIRATION if method == "push" else 0)


def _parse_num_ref(value: object) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,7}", value):
        raise HttpError(400, "La referencia son solo numeros, hasta 7.")
    return value


def _parse_phone(value: object, required: bool) -> str | None:
    if value is None or value == "":
        if required:
            raise HttpError(400, "Escrive el selular del cliente (10 digitos).")
        return None
    digits = re.sub(r"[\s()+-]", "", value) if isinstance(value, str) else ""
    match = re.fullmatch(r"(?:52)?([0-9]{10})", digits)
    if not match:
        raise HttpError(400, "El selular debe tener 10 dijitos.")
    return match[1]
