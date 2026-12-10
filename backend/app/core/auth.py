"""Authentication core: password hashing, login sessions, request identity.

Design constraints for the personal-trial milestone:

* **No new dependency.** Passwords use ``hashlib.pbkdf2_hmac`` from the standard
  library rather than adding bcrypt/argon2 to the runtime image.
* **Tokens are never stored.** A login returns ``secrets.token_urlsafe(32)``; the
  database keeps only its SHA-256. Verification is an indexed lookup, so a leak
  of the database cannot be replayed.
* **Revocation is immediate.** Logout revokes the row, deactivating the user
  invalidates every session at once, and expiry is checked on every request.
* **Absence of identity is a hard error** once authentication is required; it is
  never silently treated as "the only user".

``auth_mode`` mirrors the access gate's ``auto`` convention: staging/production
require authentication, development/test stay open so the existing suite and a
local checkout keep working.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta
from typing import Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ForbiddenError, UnauthorizedError
from app.core.logging import get_logger
from app.models.user import AuthSessionRecord, UserRecord
from app.schemas.music_document import new_id

logger = get_logger("pocketscore.auth")

PBKDF2_ALGORITHM = "pbkdf2_sha256"
PBKDF2_ITERATIONS = 260_000
SALT_BYTES = 16
MIN_PASSWORD_LENGTH = 8
SESSION_COOKIE = "ps_session"


# --------------------------------------------------------------------------- #
# password hashing
# --------------------------------------------------------------------------- #
def hash_password(password: str) -> str:
    """Return a self-describing PBKDF2 digest (algorithm/iterations stay in it)."""
    if len(password or "") < MIN_PASSWORD_LENGTH:
        raise ValueError(f"password must be at least {MIN_PASSWORD_LENGTH} characters")
    salt = secrets.token_bytes(SALT_BYTES)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return "$".join(
        [
            PBKDF2_ALGORITHM,
            str(PBKDF2_ITERATIONS),
            base64.b64encode(salt).decode("ascii"),
            base64.b64encode(digest).decode("ascii"),
        ]
    )


def verify_password(password: str, stored: str) -> bool:
    """Constant-time password check that never raises on a malformed digest."""
    try:
        algorithm, iterations, salt_b64, digest_b64 = (stored or "").split("$")
        if algorithm != PBKDF2_ALGORITHM:
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        actual = hashlib.pbkdf2_hmac("sha256", (password or "").encode("utf-8"), salt, int(iterations))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


# --------------------------------------------------------------------------- #
# configuration
# --------------------------------------------------------------------------- #
def auth_enabled() -> bool:
    """True when this deployment must authenticate every request."""
    return get_settings().authentication_required


def session_ttl() -> timedelta:
    return timedelta(hours=get_settings().session_ttl_hours)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# --------------------------------------------------------------------------- #
# users
# --------------------------------------------------------------------------- #
def get_user(session: Session, user_id: str) -> Optional[UserRecord]:
    return session.get(UserRecord, user_id)


def get_user_by_username(session: Session, username: str) -> Optional[UserRecord]:
    return session.execute(
        select(UserRecord).where(UserRecord.username == (username or "").strip().lower())
    ).scalars().first()


def create_user(
    session: Session,
    username: str,
    password: str,
    *,
    display_name: Optional[str] = None,
    is_admin: bool = False,
) -> UserRecord:
    normalised = (username or "").strip().lower()
    if not normalised:
        raise ValueError("username is required")
    if get_user_by_username(session, normalised) is not None:
        raise ValueError(f"user {normalised!r} already exists")
    record = UserRecord(
        id=new_id("usr_"),
        username=normalised,
        display_name=(display_name or username or "")[:120],
        password_hash=hash_password(password),
        is_active=True,
        is_admin=is_admin,
    )
    session.add(record)
    session.commit()
    return record


def set_active(session: Session, user_id: str, active: bool) -> UserRecord:
    """Enable/disable an account. Disabling drops every live session at once."""
    record = session.get(UserRecord, user_id)
    if record is None:
        raise UnauthorizedError("user not found", code="USER_NOT_FOUND")
    record.is_active = active
    if not active:
        revoke_all_sessions(session, user_id, commit=False)
    session.commit()
    return record


# --------------------------------------------------------------------------- #
# sessions
# --------------------------------------------------------------------------- #
def start_session(session: Session, user: UserRecord) -> Tuple[str, AuthSessionRecord]:
    """Issue a fresh bearer token. The raw token is returned once and never stored."""
    token = secrets.token_urlsafe(32)
    expires = datetime.now(UTC) + session_ttl()
    record = AuthSessionRecord(
        id=token_digest(token),
        user_id=user.id,
        expires_at=expires,
        last_seen_at=datetime.now(UTC),
    )
    user.last_login_at = datetime.now(UTC)
    user.failed_login_count = 0
    session.add(record)
    session.commit()
    return token, record


def resolve_session(session: Session, token: str) -> Optional[UserRecord]:
    """Map a bearer token to its live user, or ``None``.

    A session is live only when the row exists, is not revoked, has not expired
    and its user is still active. Every rejection reason collapses to ``None`` so
    callers cannot distinguish "expired" from "disabled" from "unknown" - which
    would otherwise be an account-enumeration oracle.
    """
    if not token:
        return None
    record = session.get(AuthSessionRecord, token_digest(token))
    if record is None or record.revoked_at is not None:
        return None
    now = datetime.now(UTC)
    expires = record.expires_at
    if expires is not None and expires.tzinfo is None:  # SQLite hands back naive UTC
        expires = expires.replace(tzinfo=UTC)
    if expires is None or expires <= now:
        return None
    user = session.get(UserRecord, record.user_id)
    if user is None or not user.is_active:
        return None
    record.last_seen_at = now
    session.commit()
    return user


def revoke_session(session: Session, token: str) -> bool:
    """Log out. Returns True when a live session was actually revoked."""
    if not token:
        return False
    record = session.get(AuthSessionRecord, token_digest(token))
    if record is None or record.revoked_at is not None:
        return False
    record.revoked_at = datetime.now(UTC)
    session.commit()
    return True


def revoke_all_sessions(session: Session, user_id: str, *, commit: bool = True) -> int:
    rows = session.execute(
        select(AuthSessionRecord).where(
            AuthSessionRecord.user_id == user_id, AuthSessionRecord.revoked_at.is_(None)
        )
    ).scalars()
    now = datetime.now(UTC)
    count = 0
    for row in rows:
        row.revoked_at = now
        count += 1
    if commit:
        session.commit()
    return count


def authenticate(session: Session, username: str, password: str) -> Optional[UserRecord]:
    """Verify a username/password pair without leaking which half was wrong."""
    user = get_user_by_username(session, username)
    if user is None:
        # Burn comparable time so a missing user is not faster than a bad password.
        verify_password(password, hash_password("placeholder-value"))
        return None
    if not user.is_active:
        return None
    if not verify_password(password, user.password_hash):
        user.failed_login_count = (user.failed_login_count or 0) + 1
        session.commit()
        return None
    return user


def require_identity(user: Optional[UserRecord]) -> UserRecord:
    """Turn "no identity" into the correct HTTP error for a protected endpoint."""
    if user is None:
        if not auth_enabled():
            raise ForbiddenError(
                "this endpoint requires an authenticated user", code="AUTH_REQUIRED"
            )
        raise UnauthorizedError("login required", code="AUTH_REQUIRED")
    return user
