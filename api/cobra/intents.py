import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal, TypeVar

from cobra import tutorials
from cobra.values import DAY, mexico_time, start_of_day

Intent = Literal[
    "tutoriales",
    "comercios",
    "clientes",
    "ventas",
    "reporte",
    "pendientes",
    "catalogos",
    "promociones",
    "ayuda",
    "guia",
    "saludo",
    "desconocido",
]
Fallback = Literal["hoy", "30", "todo"]
Option = TypeVar("Option")

COMMAND_INTENTS: tuple[tuple[tuple[str, ...], Intent], ...] = (
    (("comerci", "negocio"), "comercios"),
    (("venta",), "ventas"),
    (("client",), "clientes"),
    (("report",), "reporte"),
    (("pendiente", "deben"), "pendientes"),
    (("catalog",), "catalogos"),
    (("promo",), "promociones"),
)
TOPICS: tuple[tuple[tuple[str, ...], Intent], ...] = (
    (("cliente",), "clientes"),
    (("debe", "adeud", "pendiente", "sin pagar", "no me han pagado", "por cobrar"), "pendientes"),
    (("promo", "descuento", "cupon"), "promociones"),
    (("catalogo", "pedido"), "catalogos"),
    (("vend", "venta", "cobr", "gane", "ingreso", "dinero", "cuanto llevo"), "ventas"),
    (("negocios", "comercios"), "comercios"),
)
TUTORIAL_COMMANDS = ("tutorial", "guia", "aprend")
ALL_TUTORIALS = ("tutoriales", "que me puedes ensenar", "todas las guias", "lista de guias")
REPORTS = ("reporte", "resumen de", "informe")
ABOUT_DATA = (
    "cuant",
    "total",
    "vendi",
    "reporte",
    "quien",
    "cuales",
    "dime",
    "muestrame",
)
HELP = ("ayuda", "que puedes", "que sabes")
HOW_TO = re.compile(
    r"\b(como|ensename|ensenar|tutorial|paso a paso|que es|para que|donde|ayudame a|aprender"
    r"|configuro|configurar|explicame)\b"
)
VAGUE_HOW_TO = re.compile(r"\b(como|ensename|tutorial|paso a paso|donde|ayudame a|aprender)\b")
GREETING = re.compile(r"(hola|buenas|buenos dias|buenas tardes|que tal|hey)\b")
TUTORIAL_TITLE = re.compile(r"\s*c[oó]mo:(.*)", re.IGNORECASE | re.DOTALL)
LAST_DAYS = re.compile(r"(?:ultimos?|pasados?)\s+(\d{1,3})\s+dias")
COMMON_WORDS = (
    "catalogo catalogos negocio negocios comercio comercios tienda clientes cliente ventas venta "
    "reporte cuantos cuanto ultimas ultimos genera generame dame semana hoy ayer pendientes "
    "promos promociones compraron"
)
IGNORED_WORDS = frozenset(COMMON_WORDS.split())


@dataclass(frozen=True)
class Range:
    start: int | None
    end: int
    label: str

    def includes(self, moment: int) -> bool:
        return (self.start or 0) <= moment <= self.end


def normalize(text: str) -> str:
    return " ".join(re.findall("[a-z0-9/]+", tutorials.without_accents(text)))


def intent_of(message: str) -> Intent:
    text = normalize(message)
    command = re.match("/([a-z]+)", text)
    if command:
        return _command_intent(command[1], message)
    if asked_title(message) is not None:
        return "guia"
    if _mentions(text, ALL_TUTORIALS):
        return "tutoriales"
    if _mentions(text, REPORTS):
        return "reporte"
    has_tutorial = bool(tutorials.find(message))
    if HOW_TO.search(text) and has_tutorial:
        return "guia"
    if not _mentions(text, ABOUT_DATA) and tutorials.is_clear(message):
        return "guia"
    for words, intent in TOPICS:
        if _mentions(text, words):
            return intent
    if has_tutorial or VAGUE_HOW_TO.search(text):
        return "guia"
    if GREETING.match(text):
        return "saludo"
    return "ayuda" if _mentions(text, HELP) else "desconocido"


def asked_title(message: str) -> str | None:
    match = TUTORIAL_TITLE.fullmatch(message)
    return match[1].strip() if match else None


def range_of(message: str, now: int, fallback: Fallback) -> Range:
    text = normalize(message)
    today = start_of_day(now)
    days = LAST_DAYS.search(text)
    if days:
        count = max(1, int(days[1]))
        return Range(today - (count - 1) * DAY, now, f"los últimos {count} días")
    if _mentions(text, ("antier", "anteayer")):
        return Range(today - 2 * DAY, today - DAY, "antier")
    if "ayer" in text:
        return Range(today - DAY, today, "ayer")
    if "hoy" in text:
        return Range(today, now, "hoy")
    if "semana" in text:
        return Range(today - 6 * DAY, now, "los últimos 7 días")
    first_of_month = mexico_time(today).replace(day=1)
    if "mes" in text:
        return Range(int(first_of_month.timestamp() * 1000), now, "este mes")
    if "ano" in text:
        return Range(int(first_of_month.replace(month=1).timestamp() * 1000), now, "este año")
    if _mentions(text, ("siempre", "todo el tiempo", "historico", "total")):
        return Range(None, now, "desde siempre")
    if fallback == "hoy":
        return Range(today, now, "hoy")
    if fallback == "30":
        return Range(today - 29 * DAY, now, "los últimos 30 días")
    return Range(None, now, "desde siempre")


def best_match(message: str, options: Iterable[tuple[str, Option]]) -> Option | None:
    scored = ((mention_score(message, name), option) for name, option in options)
    score, best = max(scored, key=lambda result: result[0], default=(0, None))
    return best if score else None


def mention_score(message: str, name: str) -> int:
    text, target = normalize(message), normalize(name)
    if not target:
        return 0
    if target in text:
        return 10 + len(target)
    joined = target.replace(" ", "")
    parts = [part for part in target.split() if len(part) >= 4 and part not in IGNORED_WORDS]
    words = [
        word
        for word in text.split()
        if len(word) >= 3 and word not in IGNORED_WORDS and not word.startswith("/")
    ]
    scores = [_joined_score(word, joined) for word in words]
    scores += [_part_score(word, part) for word in words for part in parts]
    return max(scores, default=0)


def _mentions(text: str, words: Iterable[str]) -> bool:
    return any(word in text for word in words)


def _command_intent(command: str, message: str) -> Intent:
    for prefixes, intent in COMMAND_INTENTS:
        if command.startswith(prefixes):
            return intent
    if not command.startswith(TUTORIAL_COMMANDS):
        return "ayuda"
    has_topic = len(normalize(message).split()) > 1
    return "guia" if has_topic and tutorials.find(message) else "tutoriales"


def _joined_score(word: str, name: str) -> int:
    if word == name:
        return 9
    return 7 if len(name) >= 5 and _distance(word, name) <= 2 else 0


def _part_score(word: str, part: str) -> int:
    if word == part:
        return 6
    if word.startswith(part) or part.startswith(word):
        return 4
    return 3 if len(part) >= 5 and _distance(word, part) <= 1 else 0


def _distance(word: str, other: str) -> int:
    previous = list(range(len(other) + 1))
    for row, letter in enumerate(word, 1):
        current = [row]
        for column, expected in enumerate(other, 1):
            replaced = previous[column - 1] + (letter != expected)
            current.append(min(previous[column] + 1, current[-1] + 1, replaced))
        previous = current
    return previous[-1]
