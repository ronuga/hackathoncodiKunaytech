from cobra import promotion_board, promotions
from cobra.http import Request, Response, Router
from cobra.sessions import require_user

handler = Router()


@handler.route("GET", "/api/promotions")
def overview(request: Request) -> Response:
    user = require_user(request)
    return Response(body=promotion_board.overview(user.id, request.query.get("businessId")))


@handler.route("GET", "/api/promotions/cobrar")
def for_seller(request: Request) -> Response:
    user = require_user(request)
    return Response(body=promotion_board.for_seller(user.id, request.query.get("businessId")))


@handler.route("POST", "/api/promotions")
def create(request: Request) -> Response:
    return Response(201, promotion_board.create(require_user(request).id, request.json()))


@handler.route("PUT", "/api/promotions/{promotion_id}")
def update(request: Request, promotion_id: str) -> Response:
    user = require_user(request)
    return Response(body=promotion_board.update(user.id, promotion_id, request.json()))


@handler.route("DELETE", "/api/promotions/{promotion_id}")
def archive(request: Request, promotion_id: str) -> Response:
    return Response(body=promotion_board.archive(require_user(request).id, promotion_id))


@handler.route("GET", "/api/promotions/reward/{charge_id}")
def coupon(request: Request, charge_id: str) -> Response:
    return Response(body={"coupon": promotions.coupon_for(charge_id)})
