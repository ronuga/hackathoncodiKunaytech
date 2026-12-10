from cobra import accounts
from cobra.http import Request, Response, Router
from cobra.sessions import require_user

handler = Router()


@handler.route("GET", "/api/pey/account")
def get_account(request: Request) -> Response:
    return Response(body=accounts.summary(require_user(request).id))


@handler.route("PUT", "/api/pey/account")
def connect_account(request: Request) -> Response:
    return Response(body=accounts.connect(require_user(request).id, request.json()))


@handler.route("DELETE", "/api/pey/account")
def disconnect_account(request: Request) -> Response:
    accounts.disconnect(require_user(request).id)
    return Response(204)


@handler.route("POST", "/api/pey/qr")
def personal_qr(request: Request) -> Response:
    user = require_user(request)
    return Response(body={"qr": accounts.personal_qr(user.id, user.name)})
