import math
from datetime import datetime, timedelta, timezone

MEXICO = timezone(timedelta(hours=-6))
MINUTE = 60 * 1000
HOUR = 60 * MINUTE
DAY = 24 * HOUR


def text(value: object, limit: int) -> str:
    return " ".join(value.split())[:limit].rstrip() if isinstance(value, str) else ""


def number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float | str):
        return None
    try:
        result = float(value)
    except ValueError:
        return None
    return result if math.isfinite(result) else None


def whole(value: object, low: int, high: int, fallback: int) -> int:
    result = number(value)
    return fallback if result is None else min(high, max(low, math.floor(result)))


def rounded(value: float) -> int:
    return math.floor(value + 0.5)


def pesos(cents: int) -> str:
    return "$" + f"{cents / 100:,.2f}".rstrip("0").rstrip(".")


def mexico_time(moment: int) -> datetime:
    return datetime.fromtimestamp(moment / 1000, MEXICO)


def start_of_day(moment: int) -> int:
    day = mexico_time(moment).replace(hour=0, minute=0, second=0, microsecond=0)
    return int(day.timestamp() * 1000)
