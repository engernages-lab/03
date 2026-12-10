"""Per-owner columns for the unified library (R.4.3.3-LIB.3.5).

Revision ID: 0005_library_track_owner
Revises: 0004_library_ownership
Create Date: 2026-12-07

The library tables were built before authentication existed and therefore have
no owner. This revision adds a nullable ``owner_id`` (plus its index) to
``unified_tracks``, ``unified_playlists`` and ``playback_history``. What ``NULL``
means is **not** the same in all three, and it is load-bearing:

* ``unified_tracks`` - a track with ``is_local = false`` is a public platform
  catalogue entry, deliberately ownerless: every authenticated user may see it.
  On an ``is_local = true`` row, ``NULL`` means *unclaimed* (a pre-ownership
  upload) and the row is visible to nobody. Nothing here or later may attribute
  such a row to a user, so this migration only adds the column - it never fills
  it in.
* ``unified_playlists`` - ``owner_id IS NULL AND is_user_owned = false`` is a
  public/provider playlist that everybody may read and nobody may write;
  ``owner_id IS NULL AND is_user_owned = true`` is unclaimed user data, readable
  by nobody.
* ``playback_history`` - ``NULL`` is unclaimed history: invisible to every user
  and never deleted by a user's "clear history".

Every step is guarded by introspection (``sa.inspect``), like 0003/0004, because
``0001_initial`` builds its schema from ``Base.metadata`` at run time: a fresh
database already has these columns, while an installation created before this
revision does not. Neither path may fail, and a re-run must be a no-op.

``downgrade()`` only removes what this revision added (index, then column via
``batch_alter_table`` so SQLite can rebuild the table). Other tables, and any
other column on these three, are left alone.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "0005_library_track_owner"
down_revision = "0004_library_ownership"
branch_labels = None
depends_on = None

OWNED_TABLES = (
    "unified_tracks",
    "unified_playlists",
    "playback_history",
)


# --------------------------------------------------------------------------- #
# inspection helpers (same style as 0003/0004)
# --------------------------------------------------------------------------- #
def _has_table(name: str) -> bool:
    return name in sa.inspect(op.get_bind()).get_table_names()


def _has_column(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return False
    return any(item["name"] == column for item in inspector.get_columns(table))


def _has_index(table: str, name: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return False
    return any(item["name"] == name for item in inspector.get_indexes(table))


def _index_name(table: str) -> str:
    return f"ix_{table}_owner_id"


# --------------------------------------------------------------------------- #
# entry points
# --------------------------------------------------------------------------- #
def upgrade() -> None:
    for table in OWNED_TABLES:
        if not _has_table(table):
            continue
        if not _has_column(table, "owner_id"):
            # Nullable, no server default: existing rows keep working and stay
            # NULL - i.e. public (tracks) or unclaimed (playlists/history).
            op.add_column(table, sa.Column("owner_id", sa.String(36), nullable=True))
        if not _has_index(table, _index_name(table)):
            op.create_index(_index_name(table), table, ["owner_id"])

    # The model also declares a composite index for the per-user history listing.
    # A fresh database gets it from ``Base.metadata.create_all`` in 0001, but an
    # installation upgraded from 0004 does not, so it is created here too - the
    # only index in this revision that is not simply ``ix_<table>_owner_id``.
    if _has_table("playback_history") and not _has_index(
        "playback_history", "ix_history_owner_played"
    ):
        op.create_index(
            "ix_history_owner_played", "playback_history", ["owner_id", "played_at"]
        )


def downgrade() -> None:
    if _has_index("playback_history", "ix_history_owner_played"):
        op.drop_index("ix_history_owner_played", table_name="playback_history")
    for table in OWNED_TABLES:
        if not _has_table(table):
            continue
        if _has_index(table, _index_name(table)):
            op.drop_index(_index_name(table), table_name=table)
        if _has_column(table, "owner_id"):
            # SQLite cannot drop a column in place; the batch rebuild is required.
            with op.batch_alter_table(table) as batch:
                batch.drop_column("owner_id")
