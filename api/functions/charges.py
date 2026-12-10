from cobra import charges
from cobra.http import Request, Response, Router, image
from cobra.sessions import require_user

handler = Router()


@handler.route("POST", "/api/charges")
def create(request: Request) -> Response:
    return Response(201, charges.create(require_user(request), request.json()))


@handler.route("GET", "/api/charges")
def page(request: Request) -> Response:
    return Response(body=charges.page(require_user(request).id, request.query))


@handler.route("GET", "/api/charges/current")
def current(request: Request) -> Response:
    return Response(body={"charge": charges.current(require_user(request).id)})


@handler.route("GET", "/api/charges/screen")
def screen(request: Request) -> Response:
    return Response(body={"autoTutorial": charges.auto_tutorial(require_user(request).id)})


@handler.route("PUT", "/api/charges/screen")
def set_screen(request: Request) -> Response:
    user = require_user(request)
    value = charges.set_auto_tutorial(user.id, request.json().get("autoTutorial"))
    return Response(body={"autoTutorial": value})


@handler.route("GET", "/api/charges/verify")
def verify(request: Request) -> Response:
    return Response(body=charges.verify(require_user(request).id, request.query))


@handler.route("GET", "/api/charges/{charge_id}")
def get(request: Request, charge_id: str) -> Response:
    return Response(body=charges.get(require_user(request).id, charge_id))


@handler.route("DELETE", "/api/charges/{charge_id}")
def cancel(request: Request, charge_id: str) -> Response:
    charges.cancel(require_user(request).id, charge_id)
    return Response(204)


@handler.route("GET", "/api/charges/{charge_id}/detail")
def detail(request: Request, charge_id: str) -> Response:
    return Response(body=charges.detail(require_user(request).id, charge_id))


@handler.route("POST", "/api/charges/{charge_id}/events")
def share(request: Request, charge_id: str) -> Response:
    charges.share(require_user(request).id, charge_id, request.json())
    return Response(204)


@handler.route("POST", "/api/charges/{charge_id}/regenerate")
def regenerate(request: Request, charge_id: str) -> Response:
    return Response(201, charges.regenerate(require_user(request), charge_id))


@handler.route("GET", "/api/charges/{charge_id}/public")
def public(request: Request, charge_id: str) -> Response:
    return Response(body=charges.public(charge_id))


@handler.route("GET", "/api/charges/{charge_id}/logo")
def logo(request: Request, charge_id: str) -> Response:
    content, content_type = charges.logo(charge_id)
    return image(content, content_type, "public")
