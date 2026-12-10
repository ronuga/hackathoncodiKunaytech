import secrets
from typing import Any

from cobra import offers, profiles, promotions, store
from cobra.http import HttpError
from cobra.profiles import Access
from cobra.store import Item, now_ms

MAX_PROMOTIONS = 40
ONLY_MANAGERS = "Solo el dueno o un administrador puede editar promociones."


def overview(user_id: str, business_id: object) -> dict[str, Any]:
    return _overview(profiles.require(user_id, business_id))


def for_seller(user_id: str, business_id: object) -> dict[str, Any]:
    return {"promotions": promotions.for_seller(profiles.require(user_id, business_id))}


def create(user_id: str, body: dict[str, Any]) -> dict[str, Any]:
    access = profiles.require_manager(user_id, body.get("businessId"), ONLY_MANAGERS)
    rows = promotions.rows_of(access.business_id)
    if len(rows) >= MAX_PROMOTIONS:
        raise HttpError(400, f"Puedes tener asta {MAX_PROMOTIONS} promosiones.")
    design = offers.parse(body.get("promotion"))
    _check_code(rows, design["code"])
    now = now_ms()
    promotion_id = f"{access.business_id}.{secrets.token_urlsafe(9)}"
    store.put(
        {
            "pk": f"BUSINESS#{access.business_id}",
            "sk": f"PROMOTION#{promotion_id}",
            "id": promotion_id,
            "design": design,
            "active": body.get("active") is not False,
            "archived": False,
            "created_by": user_id,
            "created_at": now,
            "updated_at": now,
        }
    )
    return _overview(access)


def update(user_id: str, promotion_id: str, body: dict[str, Any]) -> dict[str, Any]:
    access, rows = _editable(user_id, promotion_id)
    values: Item = {"updated_at": now_ms()}
    if "promotion" in body:
        values["design"] = offers.parse(body["promotion"])
        others = [row for row in rows if row["id"] != promotion_id]
        _check_code(others, values["design"]["code"])
    if isinstance(body.get("active"), bool):
        values["active"] = body["active"]
    store.update(f"BUSINESS#{access.business_id}", f"PROMOTION#{promotion_id}", values)
    return _overview(access)


def archive(user_id: str, promotion_id: str) -> dict[str, Any]:
    access, _ = _editable(user_id, promotion_id)
    values = {"archived": True, "active": False, "updated_at": now_ms()}
    store.update(f"BUSINESS#{access.business_id}", f"PROMOTION#{promotion_id}", values)
    return _overview(access)


def _editable(user_id: str, promotion_id: str) -> tuple[Access, list[Item]]:
    business_id = promotion_id.partition(".")[0]
    rows = promotions.rows_of(business_id)
    if not any(row["id"] == promotion_id for row in rows):
        raise HttpError(404, "No encontramos esa promosion.")
    return profiles.require_manager(user_id, business_id, ONLY_MANAGERS), rows


def _check_code(rows: list[Item], code: str | None) -> None:
    if code and any(row["design"]["code"] == code for row in rows):
        raise HttpError(409, "Ya tienes otra promosion con ese codijo.")


def _overview(access: Access) -> dict[str, Any]:
    now = now_ms()
    charges = promotions.charges_by_promotion(access)
    coupons = store.children(f"BUSINESS#{access.business_id}", "COUPON#")
    views = []
    for row in reversed(promotions.rows_of(access.business_id)):
        promotion = promotions.design_of(row)
        running = promotion["active"] and offers.is_live(promotion, now)
        views.append(
            {
                **promotion,
                "text": offers.describe(promotion),
                "liveNow": running and promotions.has_uses_left(promotion, charges, now),
                "stats": _stats(promotion["id"], charges.get(promotion["id"], []), coupons),
                "createdAt": row["created_at"],
            }
        )
    return {"promotions": views, "canEdit": access.is_manager}


def _stats(promotion_id: str, charges: list[Item], coupons: list[Item]) -> dict[str, int]:
    paid = [charge for charge in charges if charge["status"] == "paid"]
    deals = [deal for charge in paid for deal in charge["promotions"] if deal["id"] == promotion_id]
    issued = [coupon for coupon in coupons if coupon["promotion_id"] == promotion_id]
    paid_ids = {charge["id"] for charge in paid}
    return {
        "uses": len(paid),
        "salesCents": sum(charge["amount_cents"] for charge in paid),
        "discountCents": sum(deal["discount_cents"] for deal in deals),
        "customers": len({charge["customer_id"] for charge in paid if "customer_id" in charge}),
        "issued": len(issued),
        "redeemed": sum(coupon.get("used_charge_id") in paid_ids for coupon in issued),
    }
