from cobra import loyalty
from cobra.http import Request, Response, Router
from cobra.sessions import require_user

handler = Router()


@handler.route("GET", "/api/loyalty")
def overview(request: Request) -> Response:
    user = require_user(request)
    return Response(body=loyalty.overview(user.id, request.query.get("businessId")))


@handler.route("PUT", "/api/loyalty")
def save(request: Request) -> Response:
    return Response(body=loyalty.save(require_user(request).id, request.json()))


@handler.route("POST", "/api/loyalty/redeem")
def redeem(request: Request) -> Response:
    return Response(body=loyalty.redeem(require_user(request).id, request.json()))


@handler.route("GET", "/api/loyalty/charge/{charge_id}")
def card(request: Request, charge_id: str) -> Response:
    return Response(body={"card": loyalty.card_for(charge_id)})
