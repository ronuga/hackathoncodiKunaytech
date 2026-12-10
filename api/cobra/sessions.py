import base64
import hashlib
import hmac
import json
import time
from dataclasses import asdict, dataclass
from typing import Any

from cobra.config import app_url, derived_key
from cobra.http import HttpError, Request

SESSION_COOKIE = "cobra_session"
LOGIN_COOKIE = "cobra_google_login"
SESSION_SECONDS = 60 * 60 * 24 * 7
LOGIN_SECONDS = 60 * 10
LOGIN_PATH = "/api/auth"


@dataclass(frozen=True)
class SessionUser:
    id: str
    email: str
    name: str
    picture: str | None
    google_picture: str | None

    def view(self) -> dict[str, str | None]:
        return {
            "id": self.id,
            "email": self.email,
            "name": self.name,
            "picture": self.picture,
            "googlePicture": self.google_picture,
        }


def encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def session_cookie(user: SessionUser) -> str:
    token = _sign(asdict(user), "session", SESSION_SECONDS)
    return _cookie(SESSION_COOKIE, token, "/", SESSION_SECONDS)


def clear_session_cookie() -> str:
    return _cookie(SESSION_COOKIE, "", "/", 0)


def login_cookie(state: str, verifier: str) -> str:
    token = _sign({"state": state, "verifier": verifier}, "login", LOGIN_SECONDS)
    return _cookie(LOGIN_COOKIE, token, LOGIN_PATH, LOGIN_SECONDS)


def clear_login_cookie() -> str:
    return _cookie(LOGIN_COOKIE, "", LOGIN_PATH, 0)


def read_login(request: Request) -> tuple[str, str] | None:
    data = _verify(request.cookies.get(LOGIN_COOKIE, ""), "login")
    return (data["state"], data["verifier"]) if data else None


def require_user(request: Request) -> SessionUser:
    data = _verify(request.cookies.get(SESSION_COOKIE, ""), "session")
    if not data:
        raise HttpError(401, "Inisia sesion para continuar.")
    return SessionUser(**data)


def _cookie(name: str, value: str, path: str, max_age: int) -> str:
    secure = "; Secure" if app_url().startswith("https://") else ""
    return f"{name}={value}; Path={path}; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}"


def _signature(payload: str, purpose: str) -> str:
    return encode(hmac.new(derived_key(purpose), payload.encode(), hashlib.sha256).digest())


def _sign(data: dict[str, Any], purpose: str, seconds: int) -> str:
    content = {"data": data, "exp": int(time.time()) + seconds}
    payload = encode(json.dumps(content, separators=(",", ":")).encode())
    return f"{payload}.{_signature(payload, purpose)}"


def _verify(token: str, purpose: str) -> dict[str, Any] | None:
    payload, _, signature = token.partition(".")
    if not hmac.compare_digest(signature.encode(), _signature(payload, purpose).encode()):
        return None
    content = json.loads(decode(payload))
    return content["data"] if content["exp"] > time.time() else None
