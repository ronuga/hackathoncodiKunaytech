import math
from typing import Any

from cobra import profiles, store
from cobra.profiles import Access
from cobra.store import Item, now_ms
from cobra.values import DAY, rounded

SLEEP_DAYS = 30
NEW_DAYS = 14
FREQUENT_VISITS = 3
BANKS = {
    40002: "Banamex",
    40012: "BBVA",
    40014: "Santander",
    40021: "HSBC",
    40030: "BanBajío",
    40036: "Inbursa",
    40044: "Scotiabank",
    40058: "Banregio",
    40062: "Afirme",
    40072: "Banorte",
    40127: "Banco Azteca",
    40130: "Compartamos",
    40137: "BanCoppel",
    90638: "Nu",
    90646: "STP",
    90722: "Mercado Pago",
}


def of_business(user_id: str, business_id: object) -> dict[str, Any]:
    access = profiles.require_manager(
        user_id, business_id, "Solo el dueno o un administrador puede ver a los clientes."
    )
    return overview(store.charges_of(access.owner_id), access.business_id)


def of_all(user_id: str) -> dict[str, Any]:
    managed = [access for access in profiles.all_of(user_id) if access.is_manager]
    charges = {
        owner_id: store.charges_of(owner_id) for owner_id in {access.owner_id for access in managed}
    }
    return {"groups": [_group(access, charges[access.owner_id]) for access in managed]}


def _group(access: Access, charges: list[Item]) -> dict[str, Any]:
    business = profiles.view(access)
    return {
        "businessId": business["id"],
        "name": business["name"],
        "logoUrl": business["logoUrl"],
        **overview(charges, business["id"]),
    }


def overview(charges: list[Item], business_id: str) -> dict[str, Any]:
    now = now_ms()
    visits: dict[str, list[Item]] = {}
    for charge in charges:
        bought_here = charge["status"] == "paid" and charge.get("business_id") == business_id
        if bought_here and "customer_id" in charge:
            visits.setdefault(charge["customer_id"], []).append(charge)
    customers = [_customer(customer_id, rows, now) for customer_id, rows in visits.items()]
    customers.sort(key=lambda customer: customer["spentCents"], reverse=True)
    return {"customers": customers, "summary": _summary(customers, now)}


def _customer(customer_id: str, rows: list[Item], now: int) -> dict[str, Any]:
    spent = sum(row["amount_cents"] for row in rows)
    first_at = min(row["paid_at"] for row in rows)
    last_at = max(row["paid_at"] for row in rows)
    count = len(rows)
    every_days = max(1, rounded((last_at - first_at) / DAY / (count - 1))) if count > 1 else None
    return {
        "id": customer_id,
        "name": None,
        "bank": next((BANKS[r["bank_code"]] for r in rows if r.get("bank_code") in BANKS), None),
        "visits": count,
        "spentCents": spent,
        "averageCents": rounded(spent / count),
        "firstAt": first_at,
        "lastAt": last_at,
        "everyDays": every_days,
        "segment": _segment(count, first_at, last_at, now),
    }


def _segment(visits: int, first_at: int, last_at: int, now: int) -> str:
    if now - last_at > SLEEP_DAYS * DAY:
        return "dormido"
    if visits >= FREQUENT_VISITS:
        return "frecuente"
    return "nuevo" if now - first_at <= NEW_DAYS * DAY else "ocasional"


def _summary(customers: list[dict[str, Any]], now: int) -> dict[str, int]:
    total = sum(customer["spentCents"] for customer in customers)
    visits = sum(customer["visits"] for customer in customers)
    top_count = math.ceil(len(customers) * 0.2)
    top_spent = sum(customer["spentCents"] for customer in customers[:top_count])
    return {
        "count": len(customers),
        "returning": sum(customer["visits"] > 1 for customer in customers),
        "newThisMonth": sum(customer["firstAt"] >= now - 30 * DAY for customer in customers),
        "sleeping": sum(customer["segment"] == "dormido" for customer in customers),
        "averageCents": rounded(total / visits) if visits else 0,
        "topShare": rounded(top_spent / total * 100) if total else 0,
        "topCount": top_count,
        "sleepDays": SLEEP_DAYS,
    }
