import hashlib
import json
import secrets as random
import time
from typing import Any
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from cobra.config import app_url, secrets
from cobra.sessions import SessionUser, decode, encode

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
CHECK_URL = "https://oauth2.googleapis.com/tokeninfo"
MAX_CREDENTIAL = 4096
ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
TIMEOUT_SECONDS = 8


class GoogleError(Exception):
    pass


def start() -> tuple[str, str, str]:
    state = random.token_urlsafe(32)
    verifier = random.token_urlsafe(48)
    query = urlencode(
        {
            "client_id": secrets().google_client_id,
            "redirect_uri": _callback_url(),
            "response_type": "code",
            "scope": "openid email profile",
            "prompt": "select_account",
            "state": state,
            "code_challenge": encode(hashlib.sha256(verifier.encode()).digest()),
            "code_challenge_method": "S256",
        }
    )
    return f"{AUTHORIZE_URL}?{query}", state, verifier


def finish(code: str, verifier: str) -> SessionUser:
    tokens = _post(
        TOKEN_URL,
        {
            "client_id": secrets().google_client_id,
            "client_secret": secrets().google_client_secret,
            "redirect_uri": _callback_url(),
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
        },
    )
    return _user_from(tokens.get("id_token", ""))


def verify(credential: object) -> SessionUser:
    if not isinstance(credential, str) or not 0 < len(credential) <= MAX_CREDENTIAL:
        raise GoogleError("Falta la credencial")
    _post(CHECK_URL, {"id_token": credential})
    return _user_from(credential)


def client_id() -> str:
    return secrets().google_client_id


def _post(url: str, form: dict[str, str]) -> dict[str, Any]:
    request = Request(url, data=urlencode(form).encode())
    try:
        with urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return json.load(response)
    except (OSError, ValueError) as error:
        raise GoogleError(f"Google no asepto los datos: {error}") from error


def _callback_url() -> str:
    return f"{app_url()}/api/auth/google/callback"


def _user_from(id_token: str) -> SessionUser:
    try:
        claims = json.loads(decode(id_token.split(".")[1]))
    except (IndexError, ValueError) as error:
        raise GoogleError("Google no regreso id_token") from error
    if (
        claims.get("iss") not in ISSUERS
        or claims.get("aud") != secrets().google_client_id
        or claims.get("exp", 0) < time.time()
    ):
        raise GoogleError("El id_token no es para esta app")
    if not claims.get("sub") or not claims.get("email") or claims.get("email_verified") is not True:
        raise GoogleError("La cuenta de Google no tiene un correo berificado")
    return SessionUser(
        id=claims["sub"],
        email=claims["email"],
        name=claims.get("name") or claims["email"],
        picture=claims.get("picture"),
        google_picture=claims.get("picture"),
    )
