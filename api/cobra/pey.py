import json
from dataclasses import dataclass
from http.client import HTTPException
from typing import Any, Literal, NoReturn
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

from cobra.config import pey_api_url
from cobra.http import HttpError, logger
from cobra.store import now_ms

TIMEOUT_SECONDS = 10
CHECK_TIMEOUT_SECONDS = 6
CREATE_QR = "crear el QR"

KeyCheck = Literal["accepted", "rejected", "unknown"]
Json = dict[str, Any]


@dataclass(frozen=True)
class Payer:
    clabe: str
    bank_code: int | None


@dataclass(frozen=True)
class Payment:
    paid_at: int
    payer: Payer | None


@dataclass(frozen=True)
class ChargeOrder:
    amount: float
    concept: str
    expiration: int = 0
    num_ref: str | None = None

    def body(self) -> Json:
        body: Json = {
            "amount": self.amount,
            "concept": self.concept,
            "expiration": self.expiration,
        }
        if self.num_ref:
            body["numRef"] = self.num_ref
        return body


@dataclass(frozen=True)
class PeyResponse:
    status: int
    data: Json

    @property
    def ok(self) -> bool:
        return self.status in (200, 201)


class PeyUnavailable(Exception):
    pass


def check_key(api_key: str) -> KeyCheck:
    try:
        status = _send(api_key, "POST", "/codi/qr", {}, CHECK_TIMEOUT_SECONDS).status
    except PeyUnavailable:
        return "unknown"
    if status in (401, 403):
        return "rejected"
    return "accepted" if status in (400, 422) else "unknown"


def create_qr(api_key: str, order: ChargeOrder) -> tuple[str, str]:
    data = _create(api_key, "/codi/qr", order.body(), CREATE_QR)
    pey_id, qr_string = data.get("id"), data.get("qrString")
    if not isinstance(pey_id, str) or not isinstance(qr_string, str):
        raise HttpError(502, "Pey no regreso el QR. Intenta de nuebo.")
    return pey_id, qr_string


def send_push(api_key: str, order: ChargeOrder, phone: str) -> str:
    body = {**order.body(), "phoneNumber": phone}
    data = _create(api_key, "/codi/pn", body, "mandar la notificasion")
    pey_id = data.get("transactionId")
    if not isinstance(pey_id, str):
        raise HttpError(502, "Pey no confirmo la notificasion. Intenta de nuebo.")
    return pey_id


def create_link(
    api_key: str, order: ChargeOrder, reference: str, return_url: str
) -> tuple[str, str]:
    body = {
        "amount": order.amount,
        "successUrl": return_url,
        "backUrl": return_url,
        "clientReferenceId": reference,
        "metadata": {"concept": order.concept},
    }
    data = _create(api_key, "/payment-link/create", body, "crear el link")
    pey_id, url = data.get("id"), data.get("url")
    if not isinstance(pey_id, str) or not isinstance(url, str) or not url.startswith("https://"):
        raise HttpError(502, "Pey no regreso el link. Intenta de nuebo.")
    return pey_id, url


def find_payment(api_key: str, method: str, pey_id: str) -> Payment | None:
    safe_id = quote(pey_id, safe="")
    if method == "qr":
        items = _read(api_key, f"/transaction/codi/qr/{safe_id}").get("items") or []
        paid = next((item for item in items if item.get("status") == "PAID"), None)
        return _payment(paid) if paid else None
    if method == "push":
        transaction = _read(api_key, f"/transaction/{safe_id}")
        return _payment(transaction) if transaction.get("status") == "PAID" else None
    link = _read(api_key, f"/payment-link/{safe_id}")
    if link.get("status") != "paid":
        return None
    transactions = link.get("transactions") or [{}]
    return _payment(transactions[-1])


def _payment(transaction: Json) -> Payment:
    paid_at = transaction.get("datePaid")
    return Payment(
        paid_at=int(paid_at * 1000) if paid_at else now_ms(),
        payer=_payer(transaction.get("metadata")),
    )


def _payer(metadata: object) -> Payer | None:
    if not isinstance(metadata, dict):
        return None
    clabe = "".join(char for char in str(metadata.get("clabe") or "") if char.isdigit())
    if len(clabe) != 18:
        return None
    bank_code = metadata.get("bankCode")
    return Payer(clabe=clabe, bank_code=bank_code if isinstance(bank_code, int) else None)


def _read(api_key: str, path: str) -> Json:
    response = _request(api_key, "GET", path)
    if response.status == 404:
        return {}
    return response.data if response.ok else _fail(response, "revisar el pago")


def _create(api_key: str, path: str, body: Json, action: str) -> Json:
    response = _request(api_key, "POST", path, body)
    return response.data if response.ok else _fail(response, action)


def _request(api_key: str, method: str, path: str, body: Json | None = None) -> PeyResponse:
    try:
        return _send(api_key, method, path, body, TIMEOUT_SECONDS)
    except PeyUnavailable:
        raise HttpError(
            502, "No pudimos contactar a Pey. Rebisa tu conexion e intenta de nuevo."
        ) from None


def _send(api_key: str, method: str, path: str, body: Json | None, timeout: int) -> PeyResponse:
    request = Request(
        f"{pey_api_url()}{path}",
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "cobra/1.0",
        },
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            return PeyResponse(response.status, _parse(response.read()))
    except HTTPError as error:
        return PeyResponse(error.code, _parse(error.read()))
    except (HTTPException, OSError) as error:
        logger.warning("No se pudo contactar a Pey: %s", error)
        raise PeyUnavailable from error


def _parse(raw: bytes) -> Json:
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _fail(response: PeyResponse, action: str) -> NoReturn:
    detail = response.data.get("error")
    error = detail if isinstance(detail, dict) else {}
    message = error.get("message")
    logger.warning(
        "Pey respondio %s al %s (%s): %s",
        response.status,
        action,
        error.get("requestId"),
        message or error.get("type") or "sin detalle",
    )
    if response.status in (401, 403):
        raise HttpError(
            422, "Pey ya no asepta tu yave. Vuelve a conectar tu cuenta.", "pey_rejected"
        )
    if response.status in (400, 422):
        reason = f"Pey no asepto el cobro: {message}" if message else "Pey no asepto el cobro."
        raise HttpError(400, reason)
    if response.status >= 500 and action == CREATE_QR:
        raise HttpError(
            502,
            "Pey no pudo jenerar el QR. Rebisa en tu portal de Pey que tu cuenta bancaria "
            "este activa para CoDi.",
        )
    raise HttpError(502, "Pey no esta respondiendo. Intenta de nuebo en un momento.")
