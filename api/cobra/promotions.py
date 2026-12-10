import secrets
from collections.abc import Mapping
from typing import Any

from boto3.dynamodb.conditions import Attr

from cobra import offers, store
from cobra.http import HttpError
from cobra.profiles import Access
from cobra.store import Item, now_ms
from cobra.values import DAY, HOUR

COUPON_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
COUPON_WINDOW = 6 * HOUR


def rows_of(business_id: str) -> list[Item]:
    rows = store.children(f"BUSINESS#{business_id}", "PROMOTION#")
    rows.sort(key=lambda row: row["created_at"])
    return [row for row in rows if not row["archived"]]


def design_of(row: Item) -> Item:
    return {**row["design"], "id": row["id"], "active": row["active"]}


def charges_by_promotion(access: Access) -> dict[str, list[Item]]:
    charges: dict[str, list[Item]] = {}
    for charge in store.charges_of(access.owner_id):
        if charge.get("business_id") != access.business_id:
            continue
        for deal in charge.get("promotions", []):
            charges.setdefault(deal["id"], []).append(charge)
    return charges


def holds_a_use(charge: Item | None, now: int) -> bool:
    if not charge:
        return False
    if charge["status"] == "pending":
        return charge.get("expires_at", now + 1) > now
    return charge["status"] == "paid"


def has_uses_left(promotion: Item, charges: Mapping[str, list[Item]], now: int) -> bool:
    if promotion["maxUses"] is None:
        return True
    used = sum(holds_a_use(charge, now) for charge in charges.get(promotion["id"], []))
    return used < promotion["maxUses"]


def live(access: Access, channel: str, now: int) -> list[Item]:
    running = [
        promotion
        for promotion in map(design_of, rows_of(access.business_id))
        if promotion["active"] and promotion["channels"][channel] and offers.is_live(promotion, now)
    ]
    if all(promotion["maxUses"] is None for promotion in running):
        return running
    charges = charges_by_promotion(access)
    return [promotion for promotion in running if has_uses_left(promotion, charges, now)]


def for_seller(access: Access) -> list[dict[str, Any]]:
    shown = ("id", "name", "kind", "percent", "amountCents", "minCents", "access")
    return [
        {name: promotion[name] for name in shown}
        for promotion in live(access, "cobrar", now_ms())
        if promotion["access"] == "auto"
    ]


def for_amount(access: Access, cents: int, body: dict[str, Any]) -> Item:
    now = now_ms()
    running = live(access, "cobrar", now)
    code = offers.normalize_code(body.get("code")) or None
    if code:
        unlocked = _unlock(access, code, running, now)
        promotion = next((p for p in running if p["id"] in unlocked), None)
        if not promotion:
            raise HttpError(400, "Ese codijo no exsiste, ya se uso o no aplica ahora.")
    else:
        wanted = body.get("promotionId")
        promotion = next((p for p in running if p["id"] == wanted and p["access"] == "auto"), None)
        if not promotion:
            raise HttpError(400, "Esa promosion ya no esta disponible.")
    discount = offers.amount_discount(promotion, cents)
    if discount <= 0 and promotion["minCents"] > cents:
        minimum = promotion["minCents"] / 100
        raise HttpError(400, f"Esta promosion es para cobros desde ${minimum:.2f}.")
    if discount <= 0:
        raise HttpError(400, "Esta promosion no aplica a este cobro.")
    return offers.applied(promotion, discount, code)


def claim_coupons(business_id: str, charge_id: str, deals: list[Item]) -> None:
    for deal in deals:
        if deal["code"]:
            store.update(
                f"BUSINESS#{business_id}",
                f"COUPON#{deal['code']}",
                {"used_charge_id": charge_id},
                condition=Attr("pk").exists(),
            )


def coupon_for(charge_id: str) -> dict[str, Any] | None:
    charge = store.get(f"CHARGE#{charge_id}", "CHARGE")
    if not charge or charge["status"] != "paid":
        return None
    if "business_id" not in charge or "customer_id" not in charge:
        return None
    coupon = _issued_coupon(charge) or _issue_coupon(charge)
    if not coupon:
        return None
    row = store.get(f"BUSINESS#{charge['business_id']}", f"PROMOTION#{coupon['promotion_id']}")
    if not row:
        return None
    return {
        "code": coupon["code"],
        "name": row["design"]["name"],
        "text": offers.describe(row["design"]),
        "expiresAt": coupon["expires_at"],
        "businessName": charge["business_name"],
    }


def _unlock(access: Access, code: str | None, running: list[Item], now: int) -> dict[str, str]:
    if not code:
        return {}
    unlocked = {
        promotion["id"]: code
        for promotion in running
        if promotion["access"] == "code" and promotion["code"] == code
    }
    coupon = store.get(f"BUSINESS#{access.business_id}", f"COUPON#{code}")
    if coupon and coupon["expires_at"] > now and not _is_used(coupon, now):
        rewards = {promotion["id"] for promotion in running if promotion["access"] == "reward"}
        if coupon["promotion_id"] in rewards:
            unlocked[coupon["promotion_id"]] = code
    return unlocked


def _is_used(coupon: Item, now: int) -> bool:
    if "used_charge_id" not in coupon:
        return False
    return holds_a_use(store.get(f"CHARGE#{coupon['used_charge_id']}", "CHARGE"), now)


def _issued_coupon(charge: Item) -> Item | None:
    if "coupon_code" not in charge:
        return None
    return store.get(f"BUSINESS#{charge['business_id']}", f"COUPON#{charge['coupon_code']}")


def _issue_coupon(charge: Item) -> Item | None:
    now = now_ms()
    if "coupon_code" in charge or now - charge["paid_at"] > COUPON_WINDOW:
        return None
    access = Access(charge["user_id"], {"id": charge["business_id"]})
    promotion = _reward_for(access, charge, now)
    if not promotion:
        return None
    code = "VUELVE-" + "".join(secrets.choice(COUPON_ALPHABET) for _ in range(6))
    coupon = {
        "pk": f"BUSINESS#{access.business_id}",
        "sk": f"COUPON#{code}",
        "code": code,
        "promotion_id": promotion["id"],
        "customer_id": charge["customer_id"],
        "issued_charge_id": charge["id"],
        "expires_at": now + promotion["rewardDays"] * DAY,
        "created_at": now,
    }
    store.put(coupon)
    claimed = store.update(
        charge["pk"], "CHARGE", {"coupon_code": code}, condition=Attr("coupon_code").not_exists()
    )
    if claimed:
        return coupon
    store.delete(coupon["pk"], coupon["sk"])
    current = store.get(charge["pk"], "CHARGE")
    return _issued_coupon(current) if current else None


def _reward_for(access: Access, charge: Item, now: int) -> Item | None:
    rewards = [
        promotion
        for promotion in live(access, "catalog", now) + live(access, "cobrar", now)
        if promotion["access"] == "reward"
    ]
    if not rewards:
        return None
    visits = {
        row["id"]
        for row in store.charges_of(access.owner_id)
        if row["status"] == "paid"
        and row.get("business_id") == access.business_id
        and row.get("customer_id") == charge["customer_id"]
    } | {charge["id"]}
    used = {deal["id"] for deal in charge.get("promotions", []) if deal["code"]}
    for promotion in rewards:
        earned = promotion["rewardAfter"] == "every" or len(visits) == 1
        if earned and promotion["id"] not in used:
            return promotion
    return None
