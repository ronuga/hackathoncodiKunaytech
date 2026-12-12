import logging
import os
import re
from functools import lru_cache
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from cobra.http import HttpError

logger = logging.getLogger("cobra")

MAX_TEXT = 600
ENGINES = ("neural", "standard")
SYMBOLS = re.compile(r"[*_#`«»•·]")


def speak(text: object) -> bytes:
    spoken = SYMBOLS.sub(" ", text if isinstance(text, str) else "").strip()[:MAX_TEXT]
    if not spoken:
        raise HttpError(400, "No ay nada que desir.")
    for engine in ENGINES:
        try:
            response = _client().synthesize_speech(
                Engine=engine,
                VoiceId=os.environ.get("POLLY_VOICE", "Mia"),
                LanguageCode="es-MX",
                OutputFormat="mp3",
                Text=spoken,
            )
        except (ClientError, BotoCoreError) as error:
            logger.warning("Polly no pudo con %s: %s", engine, error)
            continue
        return bytes(response["AudioStream"].read())
    raise HttpError(503, "La voz no esta disponible aorita.")


@lru_cache(maxsize=1)
def _client() -> Any:
    return boto3.client("polly")
