from cobra import team
from cobra.http import Request, Response, Router
from cobra.sessions import require_user

handler = Router()


@handler.route("POST", "/api/teams/join")
def join(request: Request) -> Response:
    return Response(201, team.join(require_user(request), request.json()))


@handler.route("POST", "/api/teams/invitations/{invite_id}/accept")
def accept_invitation(request: Request, invite_id: str) -> Response:
    return Response(201, team.accept_invitation(require_user(request), invite_id))


@handler.route("DELETE", "/api/teams/invitations/{invite_id}")
def decline_invitation(request: Request, invite_id: str) -> Response:
    return Response(body=team.decline_invitation(require_user(request), invite_id))


@handler.route("GET", "/api/teams/{business_id}")
def view(request: Request, business_id: str) -> Response:
    return Response(body=team.view(require_user(request), business_id))


@handler.route("POST", "/api/teams/{business_id}/code/rotate")
def rotate_code(request: Request, business_id: str) -> Response:
    return Response(body=team.rotate_code(require_user(request), business_id, request.json()))


@handler.route("POST", "/api/teams/{business_id}/invites")
def invite(request: Request, business_id: str) -> Response:
    return Response(201, team.invite(require_user(request), business_id, request.json()))


@handler.route("DELETE", "/api/teams/{business_id}/invites/{invite_id}")
def drop_invite(request: Request, business_id: str, invite_id: str) -> Response:
    return Response(body=team.drop_invite(require_user(request), business_id, invite_id))


@handler.route("POST", "/api/teams/{business_id}/requests/{request_id}/accept")
def accept_request(request: Request, business_id: str, request_id: str) -> Response:
    user = require_user(request)
    return Response(201, team.accept_request(user, business_id, request_id, request.json()))


@handler.route("PATCH", "/api/teams/{business_id}/members/{member_id}")
def update_member(request: Request, business_id: str, member_id: str) -> Response:
    user = require_user(request)
    return Response(body=team.update_member(user, business_id, member_id, request.json()))


@handler.route("DELETE", "/api/teams/{business_id}/members/{member_id}")
def remove_member(request: Request, business_id: str, member_id: str) -> Response:
    return Response(body=team.remove_member(require_user(request), business_id, member_id))


@handler.route("DELETE", "/api/teams/{business_id}/membership")
def leave(request: Request, business_id: str) -> Response:
    team.leave(require_user(request), business_id)
    return Response(204)
