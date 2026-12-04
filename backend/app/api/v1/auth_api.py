"""Login, logout and identity endpoints (R.4.3 B1).

These are the only routes that work without an identity. Everything else in
``/api/v1`` resolves the caller through ``app.api.deps`` and enforces ownership,
so a request that is not attributable to a user cannot read or write user data.
"""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import bearer_token, current_user_optional, session_tokens
from app.core import auth
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import UnauthorizedError
from app.core.logging import get_logger

router = APIRouter()
logger = get_logger("pocketscore.auth.api")


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class LoginResponse(BaseModel):
    token: str
    expires_at: str
    user: Dict[str, Any]


@router.get("/status")
def auth_status() -> Dict[str, Any]:
    """Whether this deployment requires login (drives the SPA gate)."""
    settings = get_settings()
    return {
        "authentication_required": settings.authentication_required,
        "session_ttl_hours": settings.session_ttl_hours,
        "mode": (settings.auth_mode or "auto").strip().lower(),
    }


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> LoginResponse:
    user = auth.authenticate(db, payload.username, payload.password)
    if user is None:
        # One message for "no such user", "wrong password" and "disabled":
        # distinguishing them is an account-enumeration oracle.
        raise UnauthorizedError("用户名或密码错误", code="INVALID_CREDENTIALS")
    token, record = auth.start_session(db, user)
    # The cookie keeps the SPA working on refresh; the token body lets scripts
    # and the API tests use a bearer header instead.
    response.set_cookie(
        auth.SESSION_COOKIE,
        token,
        httponly=True,
        samesite="lax",
        secure=get_settings().requires_hardened_secrets,
        max_age=int(auth.session_ttl().total_seconds()),
        path="/",
    )
    logger.info("user %s logged in", user.username)
    return LoginResponse(
        token=token,
        expires_at=record.expires_at.isoformat(),
        user=user.as_dict(),
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> Response:
    # Revoke every credential that could be a session: a client may hold both a
    # cookie and a bearer token, and neither should survive its own logout.
    for token in session_tokens(request):
        auth.revoke_session(db, token)
    response.delete_cookie(auth.SESSION_COOKIE, path="/")
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me")
def me(
    request: Request,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    user = current_user_optional(request, db)
    if user is None:
        raise UnauthorizedError("未登录", code="AUTH_REQUIRED")
    return user.as_dict()
