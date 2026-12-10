from cobra import customers
from cobra.http import Request, Response, Router
from cobra.sessions import require_user

handler = Router()


@handler.route("GET", "/api/customers")
def of_business(request: Request) -> Response:
    user = require_user(request)
    return Response(body=customers.of_business(user.id, request.query.get("businessId")))


@handler.route("GET", "/api/customers/all")
def of_all(request: Request) -> Response:
    return Response(body=customers.of_all(require_user(request).id))
