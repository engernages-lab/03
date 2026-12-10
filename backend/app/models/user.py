"""User accounts and login sessions (R.4.3 B1).

The backend previously had no user identity at all: a single shared access-gate
credential guarded everything, so any holder could read every project. Personal
trial requires that each request be attributable to one user and that user
resources be isolated, so this module introduces the minimum identity model:

* :class:`UserRecord` - one row per human account. Passwords are stored only as
  a PBKDF2-SHA256 digest (see ``app.core.auth``); nothing reversible is kept.
* :class:`AuthSessionRecord` - one row per *active login*. The primary key is the
  SHA-256 of the bearer token, never the token itself, so a database leak cannot
  be replayed as a live session.

Deactivating a user (``is_active = False``) or revoking a session row takes
effect immediately on the next request; nothing is cached client-side.
"""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.base import TimestampMixin, utcnow


class UserRecord(Base, TimestampMixin):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    username: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    display_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    # ``pbkdf2_sha256$<iterations>$<salt-b64>$<digest-b64>``
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    __table_args__ = (Index("ix_users_username", "username", unique=True),)

    def as_dict(self) -> dict:
        return {
            "user_id": self.id,
            "username": self.username,
            "display_name": self.display_name,
            "is_active": self.is_active,
            "created_at": self.created_at,
        }


class AuthSessionRecord(Base):
    __tablename__ = "auth_sessions"

    # SHA-256 hex of the opaque bearer token handed to the client.
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        Index("ix_auth_sessions_user", "user_id"),
        Index("ix_auth_sessions_expires", "expires_at"),
    )
