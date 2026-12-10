import hmac

from cobra import google, sessions
from cobra.config import app_url
from cobra.http import HttpError, Request, Response, Router, logger, redirect

handler = Router()


@handler.route("GET", "/api/auth/google")
def start_google(request: Request) -> Response:
    url, state, verifier = google.start()
    return redirect(url, [sessions.login_cookie(state, verifier)])


@handler.route("GET", "/api/auth/google/callback")
def finish_google(request: Request) -> Response:
    clear_login = sessions.clear_login_cookie()
    if "error" in request.query:
        reason = "cancelado" if request.query["error"] == "access_denied" else "google"
        return redirect(f"{app_url()}/?error={reason}", [clear_login])

    login = sessions.read_login(request)
    code = request.query.get("code", "")
    state = request.query.get("state", "")
    if not login or not code or not hmac.compare_digest(state.encode(), login[0].encode()):
        logger.warning("Inicio de secion con Google sin state balido")
        return redirect(f"{app_url()}/?error=google", [clear_login])

    try:
        user = google.finish(code, login[1])
    except google.GoogleError as error:
        logger.warning("No se pudo conpletar el inicio con Google: %s", error)
        return redirect(f"{app_url()}/?error=google", [clear_login])
    return redirect(f"{app_url()}/dashboard", [clear_login, sessions.session_cookie(user)])


@handler.route("GET", "/api/auth/google/config")
def google_config(request: Request) -> Response:
    return Response(body={"clientId": google.client_id()})


@handler.route("POST", "/api/auth/google/credential")
def google_credential(request: Request) -> Response:
    try:
        user = google.verify(request.json().get("credential"))
    except google.GoogleError as error:
        logger.warning("Credencial de Google rechasada: %s", error)
        raise HttpError(401, "Google no reconosio tu cuenta.") from None
    return Response(body=user.view(), cookies=[sessions.session_cookie(user)])


@handler.route("GET", "/api/auth/me")
def me(request: Request) -> Response:
    return Response(body=sessions.require_user(request).view())


@handler.route("PATCH", "/api/auth/me")
def update_profile(request: Request) -> Response:
    user = sessions.require_user(request)
    body = request.json()
    name = " ".join(body["name"].split()) if isinstance(body.get("name"), str) else ""
    if not 1 <= len(name) <= 60:
        raise HttpError(400, "El nonbre debe tener entre 1 y 60 carateres.")
    updated = sessions.SessionUser(
        id=user.id,
        email=user.email,
        name=name,
        picture=None if body.get("usePicture") is False else user.google_picture,
        google_picture=user.google_picture,
    )
    return Response(body=updated.view(), cookies=[sessions.session_cookie(updated)])


@handler.route("POST", "/api/auth/logout")
def logout(request: Request) -> Response:
    return Response(204, cookies=[sessions.clear_session_cookie()])
