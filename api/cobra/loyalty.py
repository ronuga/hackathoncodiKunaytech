import re
import secrets
from typing import Any

from cobra import profiles, store
from cobra.http import HttpError
from cobra.profiles import Access
from cobra.store import Item, now_ms
from cobra.values import number, rounded, text

ICONS = ("check", "star", "heart", "cup", "bag", "gift")
TITLE = "Tarjeta de lealtad"
COLOR = "#5ef2b6"
MIN_STAMPS = 3
MAX_STAMPS = 20
MAX_MILESTONES = 4
MAX_PURCHASE = 10_000_000
MAX_CUSTOMERS = 200
ONLY_MANAGERS = "Solo el dueno o un administrador puede editar la tarjeta."

Given = tuple[int, set[tuple[int, int]]]


def overview(user_id: str, business_id: object) -> dict[str, Any]:
    return _overview(profiles.require(user_id, business_id))


def save(user_id: str, body: dict[str, Any]) -> dict[str, Any]:
    access = profiles.require_manager(user_id, body.get("businessId"), ONLY_MANAGERS)
    design = parse_design(body.get("design"))
    if not design["reward"]:
        raise HttpError(400, "Escrive el premio que ganan tus clientes.")
    active = body.get("active") is True
    now = now_ms()
    current = _program(access.business_id)
    started_at = current.get("started_at") if current else None
    store.put(
        {
            "pk": f"BUSINESS#{access.business_id}",
            "sk": "LOYALTY",
            "design": design,
            "active": active,
            "started_at": started_at or (now if active else None),
            "updated_at": now,
        }
    )
    return _overview(access)


def redeem(user_id: str, body: dict[str, Any]) -> dict[str, Any]:
    access = profiles.require(user_id, body.get("businessId"))
    program = _program(access.business_id)
    if not program:
        raise HttpError(404, "Este negosio no tiene tarjeta de lealtad.")
    customer_id = body.get("customerId")
    if not isinstance(customer_id, str) or not re.fullmatch(r"CL-[A-Z0-9]{4,12}", customer_id):
        raise HttpError(400, "Cliente no balido.")
    progress = _progress(access, program, customer_id)
    if body.get("milestone") is None:
        if progress["available"] < 1:
            raise HttpError(400, "Este cliente todavia no conpleta su tarjeta.")
        redemption = f"FINAL#{progress['redeemed']}"
        prize = {"reward": program["design"]["reward"]}
    else:
        wanted = (number(body["milestone"]), number(body.get("cycle")))
        ready = (p for p in progress["pending"] if (p["at"], p["cycle"]) == wanted)
        pending = next(ready, None)
        if not pending:
            raise HttpError(400, "Ese premio no esta listo o ya se entrego.")
        redemption = f"STEP#{pending['cycle']}#{pending['at']}"
        prize = {
            "reward": pending["reward"],
            "milestone": pending["at"],
            "cycle": pending["cycle"],
        }
    delivered = store.put_new(
        {
            "pk": f"BUSINESS#{access.business_id}",
            "sk": f"REDEMPTION#{customer_id}#{redemption}",
            "id": secrets.token_hex(10),
            "customer_id": customer_id,
            "created_by": user_id,
            "created_at": now_ms(),
            **prize,
        }
    )
    if not delivered:
        raise HttpError(400, "Ese premio no esta listo o ya se entrego.")
    return _progress(access, program, customer_id)


def card_for(charge_id: str) -> dict[str, Any] | None:
    charge = store.get(f"CHARGE#{charge_id}", "CHARGE")
    if not charge or charge["status"] != "paid":
        return None
    if "business_id" not in charge or "customer_id" not in charge:
        return None
    program = _program(charge["business_id"])
    if not program or not program["active"]:
        return None
    design = program["design"]
    business = profiles.find(charge["user_id"], charge["business_id"])
    access = Access(charge["user_id"], business or {"id": charge["business_id"]})
    progress = _progress(access, program, charge["customer_id"], charge)
    counted = _counts(charge, program)
    return {
        "businessName": business["name"] if business else charge["business_name"],
        "design": design,
        "customerId": charge["customer_id"],
        "current": progress["current"],
        "available": progress["available"],
        "counted": counted,
        "pending": progress["pending"],
        "next": progress["next"],
        "won": _won(design, progress) if counted else None,
    }


def parse_design(value: object) -> Item:
    raw = value if isinstance(value, dict) else {}
    asked = number(raw.get("stamps"))
    stamps = 10 if asked is None else min(MAX_STAMPS, max(MIN_STAMPS, rounded(asked)))
    minimum = number(raw.get("minCents")) or 0
    color = raw.get("color")
    valid_color = isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color)
    return {
        "title": text(raw.get("title"), 40) or TITLE,
        "stamps": stamps,
        "reward": text(raw.get("reward"), 80),
        "rewards": _milestones(raw.get("rewards"), stamps),
        "minCents": min(MAX_PURCHASE, max(0, rounded(minimum))),
        "color": str(color).lower() if valid_color else COLOR,
        "icon": raw["icon"] if raw.get("icon") in ICONS else ICONS[0],
        "terms": text(raw.get("terms"), 200),
    }


def progress_of(
    design: Item, customer_id: str, earned: int, given: Given, last_at: int | None
) -> dict[str, Any]:
    stamps = design["stamps"]
    finals, milestones = given
    left = max(0, earned - finals * stamps)
    available = left // stamps
    current = stamps if available else left
    last_cycle = finals + available
    pending = [
        {"at": step["at"], "reward": step["reward"], "cycle": cycle}
        for cycle in range(last_cycle + 1)
        for step in design["rewards"]
        if step["at"] <= (stamps if cycle < last_cycle else left - available * stamps)
        and (cycle, step["at"]) not in milestones
    ]
    final = {"at": stamps, "reward": design["reward"]}
    upcoming = next((step for step in design["rewards"] if step["at"] > current), final)
    return {
        "customerId": customer_id,
        "earned": earned,
        "redeemed": finals,
        "current": current,
        "available": available,
        "pending": pending,
        "next": None
        if available
        else {
            "at": upcoming["at"],
            "missing": upcoming["at"] - current,
            "reward": upcoming["reward"],
        },
        "lastAt": last_at,
    }


def _overview(access: Access) -> dict[str, Any]:
    program = _program(access.business_id)
    return {
        "program": {
            "design": program["design"],
            "active": program["active"],
            "startedAt": program.get("started_at"),
            "updatedAt": program["updated_at"],
        }
        if program
        else None,
        "canEdit": access.is_manager,
        "customers": _customers(access, program) if program else [],
    }


def _program(business_id: str) -> Item | None:
    return store.get(f"BUSINESS#{business_id}", "LOYALTY")


def _counts(charge: Item, program: Item) -> bool:
    return (
        charge["status"] == "paid"
        and "started_at" in program
        and charge["paid_at"] >= program["started_at"]
        and charge["amount_cents"] >= program["design"]["minCents"]
    )


def _customers(access: Access, program: Item) -> list[dict[str, Any]]:
    visits: dict[str, list[int]] = {}
    for charge in store.charges_of(access.owner_id):
        ours = charge.get("business_id") == access.business_id and "customer_id" in charge
        if ours and _counts(charge, program):
            visits.setdefault(charge["customer_id"], []).append(charge["paid_at"])
    recent = sorted(visits.items(), key=lambda visit: max(visit[1]), reverse=True)[:MAX_CUSTOMERS]
    given = _given(access.business_id, "")
    return [
        progress_of(
            program["design"],
            customer_id,
            len(moments),
            given.get(customer_id, (0, set())),
            max(moments),
        )
        for customer_id, moments in recent
    ]


def _progress(
    access: Access, program: Item, customer_id: str, latest: Item | None = None
) -> dict[str, Any]:
    charges = {charge["id"]: charge for charge in store.charges_of(access.owner_id)}
    if latest:
        charges[latest["id"]] = latest
    moments = [
        charge["paid_at"]
        for charge in charges.values()
        if charge.get("business_id") == access.business_id
        and charge.get("customer_id") == customer_id
        and _counts(charge, program)
    ]
    given = _given(access.business_id, customer_id).get(customer_id, (0, set()))
    last_at = max(moments, default=None)
    return progress_of(program["design"], customer_id, len(moments), given, last_at)


def _given(business_id: str, customer_id: str) -> dict[str, Given]:
    prefix = f"REDEMPTION#{customer_id}#" if customer_id else "REDEMPTION#"
    given: dict[str, Given] = {}
    for row in store.children(f"BUSINESS#{business_id}", prefix):
        finals, milestones = given.get(row["customer_id"], (0, set()))
        if "milestone" in row:
            milestones.add((row["cycle"], row["milestone"]))
        else:
            finals += 1
        given[row["customer_id"]] = (finals, milestones)
    return given


def _won(design: Item, progress: dict[str, Any]) -> str | None:
    if progress["available"]:
        return design["reward"]
    reached = (step["reward"] for step in design["rewards"] if step["at"] == progress["current"])
    return next(reached, None)


def _milestones(value: object, stamps: int) -> list[Item]:
    steps: dict[int, Item] = {}
    for raw in value if isinstance(value, list) else []:
        step = raw if isinstance(raw, dict) else {}
        at = rounded(number(step.get("at")) or 0)
        reward = text(step.get("reward"), 80)
        if 1 <= at < stamps and reward and at not in steps:
            steps[at] = {"at": at, "reward": reward}
    return [steps[at] for at in sorted(steps)][:MAX_MILESTONES]
