"""Same-origin checkout endpoint for authenticated catalog purchases."""

import hmac
import json
import sqlite3

from app.api.auth_routes import session_token
from app.auth import AuthError


def purchase_response(environ, store, catalog):
    headers = [("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")]
    try:
        if environ.get("REQUEST_METHOD", "GET").upper() != "POST":
            headers.append(("Allow", "POST"))
            raise AuthError(405, "Método no permitido.")
        host = environ.get("HTTP_HOST") or environ.get("SERVER_NAME", "localhost")
        expected_origin = f"{environ.get('wsgi.url_scheme', 'http')}://{host}"
        if environ.get("HTTP_ORIGIN", "") != expected_origin:
            raise AuthError(403, "La solicitud debe realizarse desde el catálogo.")
        if environ.get("CONTENT_TYPE", "").split(";", 1)[0].strip() != "application/json":
            raise AuthError(415, "Envía la solicitud en formato JSON.")
        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
        except (TypeError, ValueError):
            raise AuthError(400, "La solicitud no es válida.")
        if length <= 0 or length > 8192:
            raise AuthError(413 if length > 8192 else 400, "La solicitud no es válida.")
        try:
            data = json.loads(environ["wsgi.input"].read(length).decode("utf-8"))
        except (ValueError, UnicodeError):
            raise AuthError(400, "La solicitud no contiene un JSON válido.")
        if not isinstance(data, dict):
            raise AuthError(400, "La solicitud no es válida.")

        session = store.session(session_token(environ))
        if not session["authenticated"]:
            raise AuthError(401, "Inicia sesión para confirmar tu compra.")
        csrf = environ.get("HTTP_X_CSRF_TOKEN", "")
        if not csrf or not hmac.compare_digest(csrf.encode(), session["csrf_token"].encode()):
            raise AuthError(403, "No pudimos verificar la solicitud. Recarga la página.")
        try:
            result = store.create_purchase(session["user"]["id"], data.get("items"), catalog)
        except ValueError as error:
            status = 409 if str(error).startswith("Solo quedan ") else 400
            raise AuthError(status, str(error)) from error
        return 201, result, headers
    except AuthError as error:
        return error.status, {"error": str(error)}, headers
    except (sqlite3.Error, OSError):
        return 503, {"error": "No pudimos registrar tu compra. Inténtalo más tarde."}, headers
