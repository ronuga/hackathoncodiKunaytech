import re
import unicodedata

from cobra.http import HttpError
from cobra.store import Item
from cobra.values import mexico_time, number, pesos, rounded, text, whole

KINDS = ("percent", "amount", "nxm", "price", "shipping")
ACCESS = ("auto", "code", "reward")
MAX_CENTS = 99_999_999
MAX_TARGETS = 100
CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")


def applied(promotion: Item, cents: int, code: str | None = None) -> Item:
    return {
        "id": promotion["id"],
        "name": promotion["name"],
        "kind": promotion["kind"],
        "discount_cents": cents,
        "code": code,
    }


def normalize_code(value: object) -> str:
    if not isinstance(value, str):
        return ""
    plain = unicodedata.normalize("NFD", value.upper())
    return re.sub(r"[^A-Z0-9-]", "", plain)[:20]


def parse(value: object) -> Item:
    raw = value if isinstance(value, dict) else {}
    kind = raw.get("kind") if raw.get("kind") in KINDS else "percent"
    access = raw.get("access") if raw.get("access") in ACCESS else "auto"
    targets = _targets(raw.get("targets")) if raw.get("scope") == "products" else []
    scope = "products" if targets else "all"
    name = text(raw.get("name"), 60)
    if not name:
        raise HttpError(400, "Ponle nonbre a la promosion.")

    percent = whole(raw.get("percent"), 0, 90, 0)
    amount = whole(raw.get("amountCents"), 0, MAX_CENTS, 0)
    buy = whole(raw.get("buy"), 2, 10, 2)
    pay = whole(raw.get("pay"), 1, 9, 1)
    if kind == "percent" and percent < 1:
        raise HttpError(400, "El desquento debe ser de 1% a 90%.")
    if kind == "amount" and amount < 1:
        raise HttpError(400, "Escrive cuanto desquentas.")
    if kind == "price" and amount < 1:
        raise HttpError(400, "Escrive el precio espesial.")
    if kind == "nxm" and pay >= buy:
        raise HttpError(400, 'En "lleva N y paga M", M debe ser menor que N.')
    if kind == "price" and scope == "all":
        raise HttpError(400, "Elije los productos con precio espesial.")

    code = normalize_code(raw.get("code")) if access == "code" else None
    if code is not None and len(code) < 3:
        raise HttpError(400, "El codijo debe tener al menos 3 letras o numeros.")

    starts_at, ends_at = _moment(raw.get("startsAt")), _moment(raw.get("endsAt"))
    if starts_at and ends_at and ends_at <= starts_at:
        raise HttpError(400, "La fecha de fin debe ser despues del inicio.")
    max_uses = raw.get("maxUses")
    return {
        "name": name,
        "kind": kind,
        "percent": percent if kind == "percent" else 0,
        "amountCents": amount if kind in ("amount", "price") else 0,
        "buy": buy if kind == "nxm" else 0,
        "pay": pay if kind == "nxm" else 0,
        "scope": scope,
        "targets": targets,
        "minCents": whole(raw.get("minCents"), 0, MAX_CENTS, 0),
        "access": access,
        "code": code,
        "rewardAfter": "every" if raw.get("rewardAfter") == "every" else "first",
        "rewardDays": whole(raw.get("rewardDays"), 1, 365, 30),
        "channels": _channels(raw.get("channels"), kind in ("percent", "amount") and not targets),
        "schedule": _schedule(raw.get("schedule")),
        "startsAt": starts_at,
        "endsAt": ends_at,
        "maxUses": None if max_uses in (None, "") else whole(max_uses, 1, 1_000_000, 1),
    }


def is_live(promotion: Item, now: int) -> bool:
    if promotion["startsAt"] and now < promotion["startsAt"]:
        return False
    if promotion["endsAt"] and now >= promotion["endsAt"]:
        return False
    moment = mexico_time(now)
    day = moment.isoweekday() % 7
    clock = f"{moment:%H:%M}"
    days = promotion["schedule"]["days"]
    start, end = promotion["schedule"]["from"], promotion["schedule"]["to"]
    if start and end:
        crosses_midnight = start > end
        if crosses_midnight and clock < end:
            day = (day + 6) % 7
        elif clock < start or (not crosses_midnight and clock >= end):
            return False
    return not days or day in days


def describe(promotion: Item) -> str:
    where = "" if promotion["scope"] == "all" else " en productos elegidos"
    amount = pesos(promotion["amountCents"])
    what = {
        "percent": f"{promotion['percent']}% de descuento{where}",
        "amount": f"{amount} menos{where}",
        "nxm": f"{promotion['buy']}x{promotion['pay']}{where}",
        "price": f"Precio especial de {amount}{where}",
        "shipping": "Envío gratis",
    }[promotion["kind"]]
    minimum = promotion["minCents"]
    return f"{what} en compras desde {pesos(minimum)}" if minimum else what


def amount_discount(promotion: Item, cents: int) -> int:
    if cents < promotion["minCents"]:
        return 0
    if promotion["kind"] == "percent":
        return rounded(cents * promotion["percent"] / 100)
    if promotion["kind"] == "amount":
        return min(promotion["amountCents"], cents - 1)
    return 0


def _targets(value: object) -> list[str]:
    if not isinstance(value, list):
        return []
    names = dict.fromkeys(target[:80] for target in value if isinstance(target, str))
    return list(names)[:MAX_TARGETS]


def _channels(value: object, sells_in_person: bool) -> dict[str, bool]:
    raw = value if isinstance(value, dict) else {}
    channels = {
        "catalog": raw.get("catalog") is not False,
        "cobrar": sells_in_person and raw.get("cobrar") is True,
    }
    if not any(channels.values()):
        raise HttpError(400, "Elije donde aplica: catalogo o Cobrar.")
    return channels


def _schedule(value: object) -> Item:
    raw = value if isinstance(value, dict) else {}
    asked = raw["days"] if isinstance(raw.get("days"), list) else []
    days = sorted({day for day in asked if type(day) is int and 0 <= day <= 6})
    start, end = _clock(raw.get("from")), _clock(raw.get("to"))
    return {
        "days": [] if len(days) == 7 else days,
        "from": start if end else None,
        "to": end if start else None,
    }


def _clock(value: object) -> str | None:
    return value if isinstance(value, str) and CLOCK.fullmatch(value) else None


def _moment(value: object) -> int | None:
    moment = number(value)
    return int(moment) if moment and 0 < moment < 1e15 else None
