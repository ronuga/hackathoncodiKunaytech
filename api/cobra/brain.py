import json
import logging
import os
import re
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from cobra.intents import Intent
from cobra.values import mexico_time

logger = logging.getLogger("cobra")

DEFAULT_MODEL = "us.amazon.nova-2-lite-v1:0"
REST_SECONDS = 5 * 60
RESTING_ERRORS = frozenset(
    {"ThrottlingException", "AccessDeniedException", "ServiceQuotaExceededException"}
)
MAX_ROWS = 8
TOPICS: dict[str, Intent] = {
    "comercios": "comercios",
    "ventas": "ventas",
    "clientes": "clientes",
    "pendientes": "pendientes",
    "reporte": "reporte",
    "catalogos": "catalogos",
    "promociones": "promociones",
    "guia": "guia",
    "tutoriales": "tutoriales",
    "ayuda": "ayuda",
}
PERIODS = {
    "hoy": "hoy",
    "ayer": "ayer",
    "antier": "antier",
    "semana": "semana",
    "mes": "mes",
    "año": "ano",
    "siempre": "siempre",
}
WEEKDAYS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")
THINKING = re.compile(r"<thinking>.*?</thinking>", re.DOTALL)
TOOL = {
    "toolSpec": {
        "name": "consultar_cobra",
        "description": (
            "Consulta los datos reales del usuario en Cobra (ventas, clientes, cobros "
            "pendientes, reportes, catalogos, promociones, sus negocios) o una guia paso a "
            "paso para usar la app."
        ),
        "inputSchema": {
            "json": {
                "type": "object",
                "properties": {
                    "tema": {
                        "type": "string",
                        "enum": list(TOPICS),
                        "description": (
                            "ventas: cuanto vendio. clientes: quien le compro. pendientes: "
                            "cobros sin pagar o quien le debe. reporte: reporte completo de "
                            "un negocio. comercios: resumen de todos sus negocios hoy. "
                            "guia: como hacer algo en la app. tutoriales: lista de guias. "
                            "ayuda: que sabe hacer el asistente."
                        ),
                    },
                    "negocio": {
                        "type": "string",
                        "description": "Nombre exacto de uno de sus negocios, si aplica.",
                    },
                    "periodo": {
                        "type": "string",
                        "enum": [*PERIODS, "dias"],
                        "description": "Periodo que pide. Usa dias para los ultimos N dias.",
                    },
                    "dias": {
                        "type": "integer",
                        "description": "Cuantos dias, solo si periodo es dias.",
                    },
                },
                "required": ["tema"],
            }
        },
    }
}


@dataclass(frozen=True)
class Route:
    intent: Intent
    message: str


_resting_until = 0.0


def model_id() -> str:
    return os.environ.get("BEDROCK_MODEL_ID", "").strip() or DEFAULT_MODEL


def available() -> bool:
    enabled = os.environ.get("BEDROCK_ENABLED", "1") != "0"
    return enabled and time.monotonic() >= _resting_until


def route(message: str, businesses: list[str], current: str | None, now: int) -> Route | str | None:
    content = _converse(
        system=_router_prompt(businesses, current, now),
        messages=[{"role": "user", "content": [{"text": message}]}],
        toolConfig={"tools": [TOOL], "toolChoice": {"auto": {}}},
        inferenceConfig={"maxTokens": 500, "temperature": 0.2},
    )
    if content is None:
        return None
    for block in content:
        if "toolUse" in block:
            return _route_of(message, block["toolUse"].get("input") or {})
    return _text_of(content) or None


def narrate(question: str, reply: dict[str, Any]) -> str | None:
    facts = json.dumps(_facts_of(reply), ensure_ascii=False)
    content = _converse(
        system=[
            {
                "text": (
                    "Eres Cobra, el asistente de un comercio mexicano. Te paso la pregunta "
                    "del usuario y los datos reales que encontraste. Contesta en espanol de "
                    "Mexico, calido y directo, en 1 a 3 frases cortas, sin markdown ni listas. "
                    "Usa solo los numeros que vienen en los datos, tal como vienen; nunca "
                    "inventes cifras. Si ves algo util (un cliente que regresa, un cobro "
                    "pendiente grande, un buen dia), mencionalo en una frase."
                )
            }
        ],
        messages=[
            {
                "role": "user",
                "content": [{"text": f"Pregunta: {question}\nDatos: {facts}"}],
            }
        ],
        inferenceConfig={"maxTokens": 300, "temperature": 0.4},
    )
    return _text_of(content) if content else None


def _router_prompt(businesses: list[str], current: str | None, now: int) -> list[dict[str, str]]:
    today = mexico_time(now)
    names = ", ".join(businesses) or "ninguno todavia"
    return [
        {
            "text": (
                "Eres Cobra, el asistente de una app mexicana para cobrar con CoDi, "
                "catalogos, clientes y promociones. "
                f"Hoy es {WEEKDAYS[today.weekday()]} {today:%d/%m/%Y} en Mexico. "
                f"Negocios del usuario: {names}. "
                f"Negocio del que se esta hablando: {current or 'ninguno'}.\n"
                "Si la pregunta se contesta con sus datos o con una guia de la app, llama a "
                "consultar_cobra; no adivines datos. "
                "Si es una charla sobre su negocio (consejos para vender mas, ideas de "
                "promociones, dudas sobre CoDi o cobros), contesta tu en 2 a 4 frases en "
                "espanol de Mexico, sin markdown y sin inventar numeros del usuario. "
                "Si no tiene que ver con su negocio, di con amabilidad que solo ayudas con "
                "su negocio en Cobra."
            )
        }
    ]


def _route_of(message: str, arguments: dict[str, Any]) -> Route | None:
    intent = TOPICS.get(str(arguments.get("tema", "")))
    if intent is None:
        return None
    if intent in ("guia", "tutoriales", "ayuda"):
        return Route(intent, message)
    words: list[str] = [intent]
    business = arguments.get("negocio")
    if isinstance(business, str) and business.strip():
        words.append(business.strip())
    period = arguments.get("periodo")
    days = arguments.get("dias")
    if period == "dias" and isinstance(days, int) and days > 0:
        words.append(f"ultimos {min(days, 365)} dias")
    elif isinstance(period, str) and period in PERIODS:
        words.append(PERIODS[period])
    return Route(intent, " ".join(words))


def _facts_of(reply: dict[str, Any]) -> dict[str, Any]:
    facts: dict[str, Any] = {"resumen": reply.get("text", "")}
    table = reply.get("table")
    if table:
        facts["tabla"] = {"columnas": table["columns"], "filas": table["rows"][:MAX_ROWS]}
    cards = reply.get("cards")
    if cards:
        facts["negocios"] = [
            {"nombre": card["title"], "detalle": card.get("subtitle"), "hoy": card.get("value")}
            for card in cards
        ]
    report = reply.get("report")
    if report:
        facts["reporte"] = {stat["label"]: stat["value"] for stat in report["stats"]}
    return facts


def _text_of(content: list[dict[str, Any]]) -> str:
    text = "".join(block.get("text", "") for block in content)
    return THINKING.sub("", text).strip()


def _converse(**request: Any) -> list[dict[str, Any]] | None:
    global _resting_until
    if not available():
        return None
    try:
        response = _client().converse(modelId=model_id(), **request)
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        if code in RESTING_ERRORS:
            _resting_until = time.monotonic() + REST_SECONDS
        logger.warning("Bedrock no respondio: %s", code)
        return None
    except BotoCoreError as error:
        logger.warning("Bedrock no respondio: %s", error)
        return None
    content = response.get("output", {}).get("message", {}).get("content")
    return content if isinstance(content, list) else None


@lru_cache(maxsize=1)
def _client() -> Any:
    return boto3.client(
        "bedrock-runtime",
        config=Config(connect_timeout=3, read_timeout=12, retries={"max_attempts": 1}),
    )
