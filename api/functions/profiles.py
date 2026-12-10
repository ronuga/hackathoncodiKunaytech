from cobra import profiles
from cobra.http import Request, Response, Router, image
from cobra.sessions import require_user

handler = Router()


@handler.route("GET", "/api/profiles")
def overview(request: Request) -> Response:
    return Response(body=profiles.overview(require_user(request)))


@handler.route("PUT", "/api/profiles/active")
def set_active(request: Request) -> Response:
    return Response(body=profiles.set_active(require_user(request), request.json().get("id")))


@handler.route("POST", "/api/profiles/businesses")
def create(request: Request) -> Response:
    return Response(201, profiles.create(require_user(request), request.json()))


@handler.route("PATCH", "/api/profiles/businesses/{business_id}")
def update(request: Request, business_id: str) -> Response:
    return Response(body=profiles.update(require_user(request).id, business_id, request.json()))


@handler.route("DELETE", "/api/profiles/businesses/{business_id}")
def remove(request: Request, business_id: str) -> Response:
    profiles.remove(require_user(request).id, business_id)
    return Response(204)


@handler.route("GET", "/api/profiles/businesses/{business_id}/logo")
def logo(request: Request, business_id: str) -> Response:
    content, content_type = profiles.logo(require_user(request).id, business_id)
    return image(content, content_type, "private")
