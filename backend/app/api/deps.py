"""Shared FastAPI dependencies for identity and ownership."""

from __future__ import annotations

from typing import List, Optional

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core import auth
from app.core.db import get_db
from app.models.user import UserRecord


def session_tokens(request: Request) -> List[str]:
    """Every credential that could carry a login session, in precedence order.

    A single request can legitimately carry two different bearer-style values:
    the *access gate* credential (``Authorization: Bearer <shared token>`` in
    token mode) and the *user session* cookie. They are different secrets with
    different meanings, so both are collected and the caller tries them in order.

    Order matters and is deliberate:

    * an explicit ``Authorization: Bearer`` wins, because a script or test that
      names a session is stating intent - letting an ambient cookie override it
      would make one user's browser session silently impersonate another's;
    * the cookie is the fallback, which is what makes a token-mode gate usable:
      there the ``Authorization`` header carries the *shared* credential, it does
      not resolve to any user, and resolution falls through to the cookie.
    """
    tokens: List[str] = []
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        token = header[7:].strip()
        if token:
            tokens.append(token)
    cookie = request.cookies.get(auth.SESSION_COOKIE)
    if cookie and cookie not in tokens:
        tokens.append(cookie)
    return tokens


def bearer_token(request: Request) -> Optional[str]:
    """The session token if one is present, else ``None``.

    Kept for logout/back-compat; prefers the cookie for the reason above.
    """
    tokens = session_tokens(request)
    return tokens[0] if tokens else None


def current_user_optional(
    request: Request, db: Session = Depends(get_db)
) -> Optional[UserRecord]:
    """Resolve the caller, or ``None`` when unauthenticated.

    Every candidate credential is tried, so a request works whether the client
    authenticated with a cookie (browser), a bearer session token (script) or
    both plus a gate credential.
    """
    for token in session_tokens(request):
        user = auth.resolve_session(db, token)
        if user is not None:
            return user
    return None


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


__all__ = [
    "session_tokens",
    "bearer_token",
    "current_user",
    "current_user_optional",
    "current_owner_id",
]
