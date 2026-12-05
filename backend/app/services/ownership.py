"""Resource ownership enforcement (R.4.3 B2).

Every user-visible resource carries an ``owner_id``. The rules here are the
single place that decides whether a caller may touch a row, so no endpoint can
accidentally ship without the check:

* When authentication is disabled (development / test) ownership is not enforced,
  which keeps the existing suite and a local checkout usable.
* When authentication is enabled an owner is mandatory: a row whose ``owner_id``
  is ``NULL`` is *not* "public", it is unrunnable legacy data and stays invisible.
* A mismatch answers ``404`` rather than ``403``. Returning 403 would confirm
  that an object with that id exists, turning every list-less id space into an
  enumeration oracle.
"""

from __future__ import annotations

from typing import Any, Optional

from app.core.auth import auth_enabled
from app.core.errors import ForbiddenError, NotFoundError


def enforce() -> bool:
    """True when ownership must be checked for this deployment."""
    return auth_enabled()


def is_owner(record: Any, owner_id: Optional[str]) -> bool:
    if not enforce():
        return True
    if record is None:
        return False
    record_owner = getattr(record, "owner_id", None)
    return bool(record_owner) and record_owner == owner_id


def assert_owned(
    record: Any,
    owner_id: Optional[str],
    *,
    code: str = "RESOURCE_NOT_FOUND",
    message: str = "Resource not found",
) -> Any:
    """Raise unless ``owner_id`` owns ``record``; return the record otherwise."""
    if not enforce():
        return record
    if record is None or not is_owner(record, owner_id):
        # Same shape and status as a genuinely missing row.
        raise NotFoundError(message, code=code)
    return record


def require_owner_id(owner_id: Optional[str], *, code: str = "AUTH_REQUIRED") -> str:
    """Ownership-checking code paths need a concrete owner, never ``None``."""
    if not owner_id:
        raise ForbiddenError("an authenticated user is required for this resource", code=code)
    return owner_id


def filter_query(stmt, model, owner_id: Optional[str]):
    """Restrict a SELECT to the caller's rows when enforcement is on."""
    if not enforce():
        return stmt
    return stmt.where(model.owner_id == owner_id)


def apply_owner(record: Any, owner_id: Optional[str]) -> Any:
    """Stamp a new row with its owner (no-op when authentication is disabled)."""
    if enforce() and owner_id:
        record.owner_id = owner_id
    return record


__all__ = [
    "enforce",
    "is_owner",
    "assert_owned",
    "require_owner_id",
    "filter_query",
    "apply_owner",
]
