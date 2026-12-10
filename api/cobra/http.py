import base64
import json
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import unquote

logger = logging.getLogger("cobra")
logger.setLevel(logging.INFO)


class HttpError(Exception):
    def __init__(self, status: int, message: str, code: str | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


@dataclass(frozen=True)
class Request:
    method: str
    path: str
    query: dict[str, str]
    headers: dict[str, str]
    cookies: dict[str, str]
    raw_body: bytes

    @classmethod
    def from_event(cls, event: dict[str, Any]) -> "Request":
        body = event.get("body") or ""
        raw = base64.b64decode(body) if event.get("isBase64Encoded") else body.encode()
        cookies = (cookie.partition("=") for cookie in event.get("cookies") or [])
        return cls(
            method=event["requestContext"]["http"]["method"],
            path=event["rawPath"],
            query=event.get("queryStringParameters") or {},
            headers={name.lower(): value for name, value in event.get("headers", {}).items()},
            cookies={name.strip(): value for name, _, value in cookies},
            raw_body=raw,
        )

    def json(self) -> dict[str, Any]:
        content_type = self.headers.get("content-type", "").partition(";")[0].strip().lower()
        if content_type != "application/json":
            raise HttpError(415, "Solo aseptamos JSON.")
        try:
            data = json.loads(self.raw_body or b"{}")
        except ValueError:
            raise HttpError(400, "No entendimos los datos que mandaste.") from None
        return data if isinstance(data, dict) else {}


@dataclass(frozen=True)
class Response:
    status: int = 200
    body: Any = None
    headers: dict[str, str] = field(default_factory=dict)
    cookies: list[str] = field(default_factory=list)

    def to_event(self) -> dict[str, Any]:
        headers = {"cache-control": "no-store", "x-content-type-options": "nosniff"}
        result: dict[str, Any] = {"statusCode": self.status, "cookies": self.cookies}
        if isinstance(self.body, bytes):
            result["body"] = base64.b64encode(self.body).decode()
            result["isBase64Encoded"] = True
        elif self.body is not None:
            headers["content-type"] = "application/json; charset=utf-8"
            result["body"] = json.dumps(self.body, ensure_ascii=False)
        result["headers"] = {**headers, **self.headers}
        return result


def redirect(url: str, cookies: list[str]) -> Response:
    return Response(302, headers={"location": url}, cookies=cookies)


def image(content: bytes, content_type: str, visibility: str) -> Response:
    return Response(
        body=content,
        headers={
            "content-type": content_type,
            "cache-control": f"{visibility}, max-age=31536000, immutable",
            "content-security-policy": "default-src 'none'",
        },
    )


Handler = Callable[..., Response]


class Router:
    def __init__(self) -> None:
        self._routes: list[tuple[str, re.Pattern[str], Handler]] = []

    def route(self, method: str, path: str) -> Callable[[Handler], Handler]:
        pattern = re.compile(re.sub(r"\{(\w+)\}", r"(?P<\1>[^/]+)", path))

        def register(handler: Handler) -> Handler:
            self._routes.append((method, pattern, handler))
            return handler

        return register

    def __call__(self, event: dict[str, Any], context: object) -> dict[str, Any]:
        try:
            return self._dispatch(Request.from_event(event)).to_event()
        except HttpError as error:
            body = {"message": error.message}
            if error.code:
                body["code"] = error.code
            return Response(error.status, body).to_event()
        except Exception:
            logger.exception("Error no esperado")
            return Response(500, {"message": "Algo fayo. Intenta de nuebo."}).to_event()

    def _dispatch(self, request: Request) -> Response:
        path = request.path.rstrip("/")
        for method, pattern, handler in self._routes:
            match = pattern.fullmatch(path)
            if match and method == request.method:
                params = {name: unquote(value) for name, value in match.groupdict().items()}
                return handler(request, **params)
        raise HttpError(404, "Esta ruta no exsiste.")
