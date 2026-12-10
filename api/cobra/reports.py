import math
from dataclasses import dataclass
from typing import Any

from cobra.intents import Range
from cobra.store import Item
from cobra.values import DAY, mexico_time, rounded, start_of_day

METHODS = {"qr": "QR", "push": "A su celular", "link": "Link de pago"}
STATUSES = {
    "paid": "Pagado",
    "pending": "Pendiente",
    "expired": "Vencido",
    "canceled": "Cancelado",
}
WEEKDAYS = ("lun", "mar", "mié", "jue", "vie", "sáb", "dom")
MAX_DAYS = 31
MAX_CUSTOMERS = 5
MAX_SALES = 15


@dataclass
class Customer:
    id: str
    visits: int = 0
    cents: int = 0


def money(cents: int) -> str:
    return f"${cents / 100:,.2f}"


def short_day(moment: int) -> str:
    day = mexico_time(moment)
    return f"{WEEKDAYS[day.weekday()]} {day.day}"


def total_of(charges: list[Item]) -> int:
    return sum(charge["amount_cents"] for charge in charges)


def average_of(charges: list[Item]) -> int:
    return rounded(total_of(charges) / len(charges)) if charges else 0


def moment_of(charge: Item) -> int:
    return charge.get("paid_at") or charge["created_at"]


def during(period: Range, charges: list[Item]) -> list[Item]:
    return [charge for charge in charges if period.includes(moment_of(charge))]


def paid_in(charges: list[Item]) -> list[Item]:
    return [charge for charge in charges if charge["status"] == "paid"]


def pending_in(charges: list[Item], now: int) -> list[Item]:
    return [
        charge
        for charge in charges
        if charge["status"] == "pending" and charge.get("expires_at", now + 1) > now
    ]


def by_method(paid: list[Item]) -> list[dict[str, Any]]:
    groups = [
        (label, [charge for charge in paid if charge["method"] == method])
        for method, label in METHODS.items()
    ]
    return [
        {"label": label, "count": len(charges), "value": money(total_of(charges))}
        for label, charges in groups
        if charges
    ]


def customers_in(paid: list[Item]) -> list[Customer]:
    customers: dict[str, Customer] = {}
    for charge in paid:
        if "customer_id" not in charge:
            continue
        customer_id = charge["customer_id"]
        customer = customers.setdefault(customer_id, Customer(customer_id))
        customer.visits += 1
        customer.cents += charge["amount_cents"]
    return sorted(customers.values(), key=lambda customer: customer.cents, reverse=True)


def build(business_name: str, charges: list[Item], period: Range, now: int) -> dict[str, Any]:
    paid = paid_in(charges)
    pending = pending_in(charges, now)
    customers = customers_in(paid)
    lost = sum(charge["status"] in ("expired", "canceled") for charge in charges)
    latest = sorted(charges, key=moment_of, reverse=True)
    return {
        "title": f"Reporte de ventas de {business_name}",
        "businessName": business_name,
        "catalogName": None,
        "rangeLabel": period.label,
        "generatedAt": now,
        "stats": [
            {"label": "Vendido", "value": money(total_of(paid))},
            {"label": "Cobros pagados", "value": str(len(paid))},
            {"label": "Ticket promedio", "value": money(average_of(paid))},
            {"label": "Clientes", "value": str(len(customers))},
            {"label": "Pendientes", "value": f"{len(pending)} · {money(total_of(pending))}"},
            {"label": "Vencidos o cancelados", "value": str(lost)},
        ],
        "byMethod": by_method(paid),
        "days": _days(paid, period, now),
        "products": [],
        "customers": [
            {"name": customer.id, "visits": customer.visits, "total": money(customer.cents)}
            for customer in customers[:MAX_CUSTOMERS]
        ],
        "sales": [_sale(charge) for charge in latest[:MAX_SALES]],
    }


def _days(paid: list[Item], period: Range, now: int) -> list[dict[str, Any]]:
    cents: dict[int, int] = {}
    for charge in paid:
        day = start_of_day(moment_of(charge))
        cents[day] = cents.get(day, 0) + charge["amount_cents"]
    today = start_of_day(now)
    start = min(cents, default=today) if period.start is None else period.start
    count = min(MAX_DAYS, max(1, math.ceil((now - start) / DAY)))
    days = [today - ago * DAY for ago in reversed(range(count))]
    return [{"label": short_day(day), "cents": cents.get(day, 0)} for day in days]


def _sale(charge: Item) -> dict[str, Any]:
    return {
        "at": moment_of(charge),
        "concept": charge["concept"],
        "method": METHODS[charge["method"]],
        "amount": money(charge["amount_cents"]),
        "status": STATUSES[charge["status"]],
    }
