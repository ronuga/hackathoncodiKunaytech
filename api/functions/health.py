from cobra.http import Request, Response, Router

handler = Router()


@handler.route("GET", "/api/health")
def check(request: Request) -> Response:
    return Response(body={"ok": True})
