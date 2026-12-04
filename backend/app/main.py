"""FastAPI application factory and middleware wiring."""

from __future__ import annotations

import time
import uuid
from typing import Callable

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import __version__
from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.db import init_db
from app.core.errors import AppError, InternalError
from app.core.logging import configure_logging, get_logger, request_id_var
from app.core.paths import scrub_paths

logger = get_logger("pocketscore.app")

REQUEST_ID_HEADER = "X-Request-ID"


def _error_response(exc: AppError, request_id: str) -> JSONResponse:
    payload = exc.to_payload()
    # Defence in depth: no absolute filesystem path may reach a client, even if a
    # low-level library put one into an error detail (V1.1-C.2.3.4.2).
    if payload.get("message"):
        payload["message"] = scrub_paths(payload["message"])
    if payload.get("details"):
        payload["details"] = scrub_paths(payload["details"])
    payload["request_id"] = request_id
    headers = {REQUEST_ID_HEADER: request_id}
    if exc.status_code == 401:
        headers["WWW-Authenticate"] = "Bearer"
    return JSONResponse(status_code=exc.status_code, content={"error": payload}, headers=headers)


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_json)
    # Fail fast (with uid/gid in the message) when the data directory is not
    # writable by this process: the container runs as a non-root uid and a
    # pre-existing volume may belong to another one (V1.1-C.2.3.4.3).
    settings.verify_runtime_writable()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "PocketScore AI API - V1.0-A Foundation & Multi-Source Music Ecosystem. "
            "Unified music library, playback, AI-assisted transcription pipeline, "
            "custom pocket keyboard and dual notation (grid + jianpu) engines."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )

    # Access gate first, CORS second: middleware added later wraps earlier, so
    # CORS stays outermost and can answer preflight without credentials while
    # every real request still passes through the gate.
    from app.core.access_gate import AccessGateMiddleware, build_gate

    _gate = build_gate(settings)
    app.add_middleware(AccessGateMiddleware, gate=_gate)

    # Rate limiting sits outside the gate so an unauthenticated flood is throttled
    # before it reaches credential checks, and inside CORS so preflight is never
    # blocked by a business limit (V1.1-C.2.3.4.3).
    from app.core.ratelimit import (
        BUCKET_GENERAL,
        BUCKET_TRANSCRIPTION,
        BUCKET_UPLOAD,
        BUCKET_WAVEFORM,
        RateLimiter,
        RateLimitMiddleware,
        Rule,
        parse_cidrs,
    )

    _limiter = RateLimiter(
        {
            BUCKET_GENERAL: Rule(settings.rate_limit_requests, settings.rate_limit_window_seconds),
            BUCKET_UPLOAD: Rule(settings.upload_rate_limit_requests, settings.upload_rate_limit_window_seconds),
            BUCKET_TRANSCRIPTION: Rule(
                settings.transcription_rate_limit_requests,
                settings.transcription_rate_limit_window_seconds,
            ),
            BUCKET_WAVEFORM: Rule(
                settings.waveform_rate_limit_requests, settings.waveform_rate_limit_window_seconds
            ),
        },
        enabled=settings.rate_limiting_enabled,
        max_keys=settings.rate_limit_max_keys,
    )
    _trusted = parse_cidrs(settings.trusted_proxy_cidrs)
    app.add_middleware(RateLimitMiddleware, limiter=_limiter, trusted=_trusted)
    app.state.rate_limiter = _limiter

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=settings.cors_allow_methods,
        allow_headers=settings.cors_allow_headers,
        expose_headers=[REQUEST_ID_HEADER, "Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining"],
    )
    app.state.access_gate = _gate

    # Outermost: security headers must also be present on preflight and error
    # responses, and must not interfere with the CORS headers added further in.
    from app.core.security_headers import SecurityHeadersMiddleware, headers_for_settings

    app.add_middleware(SecurityHeadersMiddleware, headers=headers_for_settings(settings))
    app.state.security_headers = headers_for_settings(settings)

    @app.middleware("http")
    async def request_context(request: Request, call_next: Callable) -> Response:
        request_id = request.headers.get(REQUEST_ID_HEADER) or uuid.uuid4().hex
        token = request_id_var.set(request_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except AppError as exc:  # raised inside a dependency/route outside handler scope
            response = _error_response(exc, request_id)
        finally:
            request_id_var.reset(token)
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        response.headers[REQUEST_ID_HEADER] = request_id
        logger.info(
            "%s %s -> %s (%.2fms)",
            request.method,
            request.url.path,
            response.status_code,
            elapsed_ms,
            extra={"method": request.method, "path": request.url.path,
                   "status": response.status_code, "duration_ms": elapsed_ms},
        )
        return response

    @app.exception_handler(AppError)
    async def _app_error_handler(_request: Request, exc: AppError) -> JSONResponse:
        rid = request_id_var.get() or "-"
        if exc.status_code >= 500:
            logger.error("AppError %s: %s", exc.code, exc.message, exc_info=exc)
        else:
            logger.warning("AppError %s: %s", exc.code, exc.message)
        return _error_response(exc, rid)

    @app.exception_handler(RequestValidationError)
    async def _validation_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        rid = request_id_var.get() or "-"
        details = {"fields": []}
        for err in exc.errors():
            details["fields"].append(
                {
                    "loc": [str(p) for p in err.get("loc", ())],
                    "msg": err.get("msg", ""),
                    "type": err.get("type", ""),
                }
            )
        return _error_response(
            AppError("Request validation failed", code="VALIDATION_ERROR", status_code=422, details=details),
            rid,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_handler(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        rid = request_id_var.get() or "-"
        return _error_response(
            AppError(str(exc.detail), code=f"HTTP_{exc.status_code}", status_code=exc.status_code),
            rid,
        )

    @app.exception_handler(Exception)
    async def _unhandled_handler(_request: Request, exc: Exception) -> JSONResponse:  # pragma: no cover
        rid = request_id_var.get() or "-"
        logger.exception("Unhandled exception")
        return _error_response(InternalError(), rid)

    app.include_router(api_router, prefix=settings.api_v1_prefix)

    # Root-level probes for container platforms (Railway healthcheckPath).
    # Registered BEFORE the SPA catch-all, otherwise `/{full_path:path}` would
    # answer /health with index.html.
    from app.api.v1.health import readiness_payload as _readiness_payload

    @app.get("/health", include_in_schema=False)
    def health_root() -> dict:
        return {"status": "ok", "version": __version__, "stage": settings.release_stage}

    @app.get("/ready", include_in_schema=False)
    def ready_root() -> JSONResponse:
        # Pass a real session so the readiness payload also verifies the database.
        # Without it the container probe reported "ready" while never touching
        # SQLite, which is exactly the failure a readiness check exists to catch.
        from app.core.db import session_scope

        try:
            with session_scope() as session:
                payload = _readiness_payload(session)
        except Exception as exc:  # pragma: no cover - defensive
            payload = {
                "ready": False,
                "status": "degraded",
                "checks": {"database": {"ok": False, "error": f"{type(exc).__name__}: {exc}"}},
            }
        return JSONResponse(payload, status_code=200 if payload.get("ready") else 503)

    # Browser login page (R.4.3 B1). The SPA ships no login UI, and a personal
    # trial happens in a browser, so the backend renders a minimal form. It is
    # exempt from the access gate (like the login API) and issues the same
    # session cookie, so the SPA works as soon as the operator signs in.
    from fastapi.responses import HTMLResponse, RedirectResponse

    def _render_login(error: str = "", status_code: int = 200) -> HTMLResponse:
        import html as html_escape

        message = (
            f'<p class="err">{html_escape.escape(error)}</p>' if error else ""
        )
        page = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>登录 · {html_escape.escape(settings.app_name)}</title>
<style>
 body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1216;
      color:#e8eef5;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}}
 .card{{width:min(92vw,360px);background:#161b22;border:1px solid #232b36;border-radius:14px;
        padding:28px 24px;box-shadow:0 10px 40px rgba(0,0,0,.45)}}
 h1{{margin:0 0 4px;font-size:18px}} .sub{{margin:0 0 20px;color:#8b98a8;font-size:13px}}
 label{{display:block;font-size:13px;color:#a9b6c6;margin:14px 0 6px}}
 input{{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:9px;
        border:1px solid #2b3542;background:#0f1216;color:#e8eef5;font-size:15px}}
 input:focus{{outline:2px solid #3ddc97;border-color:transparent}}
 button{{width:100%;margin-top:20px;padding:11px;border:0;border-radius:9px;
         background:#3ddc97;color:#062215;font-weight:600;font-size:15px;cursor:pointer}}
 .err{{background:#3a1d22;border:1px solid #7a2b36;color:#ffb3bd;padding:9px 11px;
       border-radius:8px;font-size:13px;margin:0 0 6px}}
</style></head>
<body><form class="card" method="post" action="/login">
 <h1>{html_escape.escape(settings.app_name)}</h1>
 <p class="sub">请使用你的账户登录后继续</p>
 {message}
 <label for="username">用户名</label>
 <input id="username" name="username" autocomplete="username" required autofocus>
 <label for="password">密码</label>
 <input id="password" name="password" type="password" autocomplete="current-password" required>
 <button type="submit">登录</button>
</form></body></html>"""
        return HTMLResponse(page, status_code=status_code)

    @app.get("/login", include_in_schema=False)
    def login_page():
        if not settings.authentication_required:
            return RedirectResponse("/", status_code=303)
        return _render_login()

    @app.post("/login", include_in_schema=False)
    async def login_submit(request: Request):
        from urllib.parse import parse_qs

        from app.core import auth as auth_core
        from app.core.db import session_scope

        body = (await request.body()).decode("utf-8", "replace")
        fields = {key: values[0] for key, values in parse_qs(body).items() if values}
        username = fields.get("username", "")
        password = fields.get("password", "")

        with session_scope() as session:
            user = auth_core.authenticate(session, username, password)
            if user is None:
                # One message for unknown user / wrong password / disabled.
                return _render_login("用户名或密码错误", status_code=401)
            token, _record = auth_core.start_session(session, user)

        response = RedirectResponse("/", status_code=303)
        response.set_cookie(
            auth_core.SESSION_COOKIE,
            token,
            httponly=True,
            samesite="lax",
            secure=settings.requires_hardened_secrets,
            max_age=int(auth_core.session_ttl().total_seconds()),
            path="/",
        )
        logger.info("user %s signed in via /login", user.username)
        return response

    # Only derived artwork is a static, public-display asset. Uploaded audio,
    # MIDI and exports are private user files and must never be mounted as a
    # directory: they are served through the authenticated /api/v1 endpoints
    # with path-safety checks instead (R.4.3 B3). Mounting this narrower branch
    # means /static can no longer reach the storage root at all.
    from fastapi.staticfiles import StaticFiles

    settings.ensure_directories()
    app.mount("/static/artwork", StaticFiles(directory=str(settings.artwork_path)), name="artwork")

    # Optional: serve the built SPA from the same origin (single-service deploy).
    # Disabled under test so API 404 behaviour stays observable.
    dist = settings.frontend_dist_path
    if settings.serve_frontend and not settings.is_test and dist is not None:
        from fastapi.responses import FileResponse

        assets = dist / "assets"
        if assets.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")
        index_file = dist / "index.html"

        @app.get("/{full_path:path}", include_in_schema=False)
        def spa(full_path: str):  # pragma: no cover - static hosting
            if full_path.startswith(("api/", "static/", "assets/", "docs", "openapi.json", "redoc", "health", "ready", "login")):
                raise StarletteHTTPException(status_code=404, detail="Not Found")
            candidate = (dist / full_path).resolve()
            if full_path and dist in candidate.parents and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(index_file)

    else:

        @app.get("/", include_in_schema=False)
        def root() -> dict:
            """API descriptor, only when no SPA is mounted at the origin root."""
            return {
                "name": settings.app_name,
                "version": __version__,
                "stage": settings.release_stage,
                "docs": "/docs",
                "api": settings.api_v1_prefix,
            }

    # Root-level probes are registered above (before the SPA catch-all).

    @app.on_event("startup")
    def _startup() -> None:
        settings.ensure_directories()
        init_db()

        # Staging/production must not boot on placeholder secrets: refuse to
        # start rather than silently running with a known key.
        problems = settings.validate_hardened_secrets()
        if problems:
            for problem in problems:
                logger.error("configuration error: %s", problem)
            raise RuntimeError("refusing to start with insecure configuration: " + "; ".join(problems))

        # First-run bootstrap: a hardened deployment has no way to create its
        # first account (there is no public sign-up), so one is provisioned from
        # POCKETSCORE_BOOTSTRAP_USER/PASSWORD when that user does not exist yet.
        # The variables can then be removed from the service.
        if settings.authentication_required and settings.bootstrap_user and settings.bootstrap_password:
            from app.core import auth as auth_core
            from app.core.db import session_scope

            try:
                with session_scope() as session:
                    existing = auth_core.get_user_by_username(session, settings.bootstrap_user)
                    if existing is None:
                        auth_core.create_user(
                            session,
                            settings.bootstrap_user,
                            settings.bootstrap_password,
                            display_name=settings.bootstrap_user,
                            is_admin=True,
                        )
                        logger.warning(
                            "bootstrap account %r created: remove POCKETSCORE_BOOTSTRAP_PASSWORD "
                            "from the service variables",
                            settings.bootstrap_user,
                        )
                    else:
                        logger.info("bootstrap account %r already exists", settings.bootstrap_user)
            except ValueError as exc:
                logger.error("bootstrap account not created: %s", exc)

        logger.info("access gate: %s", _gate.describe())

        if settings.model_preload:
            from app.services.audio.model_manager import model_manager

            started = time.perf_counter()
            state = model_manager.load(warmup=True)
            logger.info(
                "model preload finished in %.2fs (status=%s, load=%.3fs, warmup=%ss)",
                time.perf_counter() - started,
                state.status,
                state.load_seconds or 0.0,
                state.warmup_seconds,
            )

        logger.info(
            "%s %s started (env=%s, db=%s)",
            settings.app_name, settings.app_version, settings.environment, settings.database_url,
        )

    return app


app = create_app()
