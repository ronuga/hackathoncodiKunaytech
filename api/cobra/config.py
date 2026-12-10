import hashlib
import hmac
import json
import os
import time
from dataclasses import dataclass
from functools import lru_cache

import boto3

SECRETS_SECONDS = 5 * 60


@dataclass(frozen=True)
class AppSecrets:
    google_client_id: str
    google_client_secret: str
    session_secret: str


_secrets: AppSecrets | None = None
_secrets_read_at = 0.0


def secrets() -> AppSecrets:
    global _secrets, _secrets_read_at
    is_fresh = time.monotonic() - _secrets_read_at < SECRETS_SECONDS
    if is_fresh and _secrets and _secrets.google_client_id and _secrets.google_client_secret:
        return _secrets
    value = boto3.client("secretsmanager").get_secret_value(SecretId=os.environ["APP_SECRET"])
    data = json.loads(value["SecretString"])
    _secrets = AppSecrets(
        google_client_id=data.get("googleClientId", "").strip(),
        google_client_secret=data.get("googleClientSecret", "").strip(),
        session_secret=data["sessionSecret"],
    )
    _secrets_read_at = time.monotonic()
    return _secrets


@lru_cache
def derived_key(purpose: str) -> bytes:
    secret = secrets().session_secret.encode()
    return hmac.new(secret, f"cobra:{purpose}".encode(), hashlib.sha256).digest()


@lru_cache(maxsize=1)
def app_url() -> str:
    parameter = boto3.client("ssm").get_parameter(Name=os.environ["APP_URL_PARAMETER"])
    return parameter["Parameter"]["Value"].rstrip("/")


def customer_url() -> str:
    return os.environ.get("CUSTOMER_URL", "").rstrip("/") or app_url()


def pey_api_url() -> str:
    return os.environ.get("PEY_API_URL", "https://api.pey.mx").rstrip("/")
