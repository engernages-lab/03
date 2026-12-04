"""Shared FastAPI dependencies for identity and ownership."""

from __future__ import annotations

from typing import Optional

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core import auth
from app.core.db import get_db
from app.models.user import UserRecord


def bearer_token(request: Request) -> Optional[str]:
    """Read the session token from the header, falling back to the cookie."""
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        token = header[7:].strip()
        if token:
            return token
    cookie = request.cookies.get(auth.SESSION_COOKIE)
    return cookie or None


def current_user_optional(
    request: Request, db: Session = Depends(get_db)
) -> Optional[UserRecord]:
    """Resolve the caller, or ``None`` when unauthenticated."""
    token = bearer_token(request)
    if not token:
        return None
    return auth.resolve_session(db, token)


def current_user(
    request: Request, db: Session = Depends(get_db)
) -> UserRecord:
    """Resolve the caller or fail; used by endpoints that create user data."""
    return auth.require_identity(current_user_optional(request, db))


def current_owner_id(
    request: Request, db: Session = Depends(get_db)
) -> Optional[str]:
    """The caller's user id, or ``None`` when ownership enforcement is off."""
    if not auth.auth_enabled():
        return None
    user = current_user_optional(request, db)
    if user is None:
        auth.require_identity(None)  # raises the right 401/403
    return user.id


__all__ = ["bearer_token", "current_user", "current_user_optional", "current_owner_id"]
