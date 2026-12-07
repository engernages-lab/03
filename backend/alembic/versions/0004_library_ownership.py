"""Library ownership: archive legacy favourites and rebuild the table per user.

Revision ID: 0004_library_ownership
Revises: 0003_users_and_ownership
Create Date: 2026-12-07

The library tables were designed before authentication existed, so their rows
have no owner. ``user_favorites`` was worse than that: its primary key was the
track id, which made a favourite a global singleton - one user's click changed
everyone's state.

This revision does not guess. Legacy favourites cannot be attributed to anyone,
so they are copied verbatim into ``user_favorites_unclaimed`` (invisible to every
user) and the live table is rebuilt empty, accepting only authenticated writes.

Safety notes that shape the code below:

* SQLite does not roll DDL back under this project's default transaction
  handling, so a failed migration is recovered from the backup taken before it
  runs (see ``docs/operations``), never by re-running the revision.
* ``0001_initial`` builds its schema from ``Base.metadata`` at run time, so a
  *fresh* database already has the new table shape. The three-state guard below
  distinguishes "legacy", "already new" and "unrecognised"; only the first is
  migrated, and an unrecognised shape aborts instead of being treated as new.
* The migration connection does not carry the application's
  ``PRAGMA foreign_keys=ON`` listener, so referential integrity is proven with an
  explicit ``PRAGMA foreign_key_check`` over the whole database.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "0004_library_ownership"
down_revision = "0003_users_and_ownership"
branch_labels = None
depends_on = None

ARCHIVE_TABLE = "user_favorites_unclaimed"
FAVORITES_TABLE = "user_favorites"

LEGACY_COLUMNS = {"track_id", "created_at", "note"}
NEW_COLUMNS = {"id", "owner_id", "track_id", "created_at", "note"}

_FOREIGN_KEY_LIST = "PRAGMA foreign_key_list"


# --------------------------------------------------------------------------- #
# inspection helpers
# --------------------------------------------------------------------------- #
def _bind():
    return op.get_bind()


def _table_names() -> set[str]:
    return set(sa.inspect(_bind()).get_table_names())


def _columns(table: str) -> dict[str, dict]:
    inspector = sa.inspect(_bind())
    if table not in inspector.get_table_names():
        return {}
    return {column["name"]: column for column in inspector.get_columns(table)}


def _primary_key(table: str) -> list[str]:
    inspector = sa.inspect(_bind())
    if table not in inspector.get_table_names():
        return []
    constraint = inspector.get_pk_constraint(table) or {}
    return list(constraint.get("constrained_columns") or [])


def _scalar(statement: str, parameters: dict | None = None):
    return _bind().exec_driver_sql(statement, parameters or None).scalar()


def _rows(statement: str, parameters: dict | None = None) -> list[tuple]:
    return [tuple(row) for row in _bind().exec_driver_sql(statement, parameters or None)]


def _fail(problem: str) -> None:
    raise RuntimeError(
        "0004_library_ownership aborted: "
        + problem
        + " - the database was left as it was found, restore the pre-migration "
        "backup instead of re-running this revision"
    )


# --------------------------------------------------------------------------- #
# S3/S11 - three-state structure guard
# --------------------------------------------------------------------------- #
def _classify_favorites() -> str:
    """Return ``legacy``, ``new`` or ``missing``; raise for anything else."""
    if FAVORITES_TABLE not in _table_names():
        # A database that has 0003 but no favourites table is not one of the two
        # supported starting points, so it is not silently "repaired".
        _fail(f"{FAVORITES_TABLE} is missing; expected either the legacy or the current table")

    columns = _columns(FAVORITES_TABLE)
    names = set(columns)
    primary_key = _primary_key(FAVORITES_TABLE)

    if names == LEGACY_COLUMNS:
        if primary_key != ["track_id"]:
            _fail(f"{FAVORITES_TABLE} looks legacy but its primary key is {primary_key}")
        if columns["track_id"]["nullable"]:
            _fail(f"{FAVORITES_TABLE}.track_id must be NOT NULL in the legacy shape")
        return "legacy"

    if NEW_COLUMNS.issubset(names):
        if columns["owner_id"]["nullable"]:
            _fail(f"{FAVORITES_TABLE}.owner_id must be NOT NULL in the current shape")
        if "id" not in primary_key:
            _fail(f"{FAVORITES_TABLE} looks current but has no id primary key")
        return "new"

    _fail(
        f"{FAVORITES_TABLE} has an unrecognised shape (columns={sorted(names)}, "
        f"pk={primary_key}); refusing to guess"
    )


# --------------------------------------------------------------------------- #
# S13 - dependencies that would make DROP TABLE unsafe
# --------------------------------------------------------------------------- #
def _assert_droppable(table: str) -> None:
    bind = _bind()

    triggers = [row[0] for row in bind.exec_driver_sql(
        "SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name=:table",
        {"table": table},
    )]
    if triggers:
        _fail(f"triggers depend on {table}: {triggers}")

    views = [
        row[0]
        for row in bind.exec_driver_sql(
            "SELECT name FROM sqlite_master WHERE type='view'"
        )
        if table in (bind.exec_driver_sql(
            "SELECT sql FROM sqlite_master WHERE type='view' AND name=:name", {"name": row[0]}
        ).scalar() or "")
    ]
    if views:
        _fail(f"views depend on {table}: {views}")

    tables = _table_names()
    for other in sorted(tables):
        if other == table:
            continue
        for foreign_key in sa.inspect(bind).get_foreign_keys(other):
            if foreign_key.get("referred_table") == table:
                _fail(
                    f"{other}.{foreign_key.get('constrained_columns')} references {table}; "
                    "dropping it would cascade or break that relationship"
                )


# --------------------------------------------------------------------------- #
# archive
# --------------------------------------------------------------------------- #
def _ensure_archive_table() -> None:
    if ARCHIVE_TABLE in _table_names():
        return
    op.create_table(
        ARCHIVE_TABLE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("track_id", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.String(280), nullable=True),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("track_id", name="uq_unclaimed_track"),
    )
    op.create_index("ix_unclaimed_created", ARCHIVE_TABLE, ["created_at"])


def _archive_rows() -> None:
    # S4: explicit column lists on both sides, never SELECT *.
    op.execute(
        f"""
        INSERT OR IGNORE INTO {ARCHIVE_TABLE}
            (track_id, created_at, note, archived_at)
        SELECT
            track_id, created_at, note, CURRENT_TIMESTAMP
        FROM {FAVORITES_TABLE}
        """
    )


def _verify_archive() -> None:
    """S8/S12 - counts, bidirectional sets and field-level equality."""
    legacy_total = int(_scalar(f"SELECT COUNT(*) FROM {FAVORITES_TABLE}") or 0)
    archive_total = int(_scalar(f"SELECT COUNT(*) FROM {ARCHIVE_TABLE}") or 0)

    missing = _rows(
        f"""
        SELECT l.track_id FROM {FAVORITES_TABLE} AS l
        LEFT JOIN {ARCHIVE_TABLE} AS a ON a.track_id = l.track_id
        WHERE a.track_id IS NULL
        LIMIT 5
        """
    )
    if missing:
        _fail(f"{len(missing)} favourite(s) were not archived, e.g. {missing[0][0]!r}")

    extra = _rows(
        f"""
        SELECT a.track_id FROM {ARCHIVE_TABLE} AS a
        LEFT JOIN {FAVORITES_TABLE} AS l ON l.track_id = a.track_id
        WHERE l.track_id IS NULL
        LIMIT 5
        """
    )
    if extra:
        # Pre-existing archive rows that the legacy table never had: either a
        # previous partial run or a foreign dataset. Never silently accepted.
        _fail(
            f"{ARCHIVE_TABLE} holds {len(extra)}+ row(s) absent from "
            f"{FAVORITES_TABLE}, e.g. {extra[0][0]!r}"
        )

    mismatched = _rows(
        f"""
        SELECT l.track_id FROM {FAVORITES_TABLE} AS l
        JOIN {ARCHIVE_TABLE} AS a ON a.track_id = l.track_id
        WHERE l.created_at IS NOT a.created_at
           OR l.note IS NOT a.note
        LIMIT 5
        """
    )
    if mismatched:
        _fail(
            f"{len(mismatched)} archived row(s) differ from the legacy record, "
            f"e.g. {mismatched[0][0]!r}"
        )

    if archive_total < legacy_total:
        _fail(f"archive holds {archive_total} row(s) for {legacy_total} legacy favourite(s)")

    legacy_null_notes = int(
        _scalar(f"SELECT COUNT(*) FROM {FAVORITES_TABLE} WHERE note IS NULL") or 0
    )
    archive_null_notes = int(
        _scalar(
            f"SELECT COUNT(*) FROM {ARCHIVE_TABLE} AS a "
            f"JOIN {FAVORITES_TABLE} AS l ON l.track_id = a.track_id WHERE a.note IS NULL"
        )
        or 0
    )
    if legacy_null_notes != archive_null_notes:
        _fail(
            f"NULL notes differ: legacy={legacy_null_notes} archived={archive_null_notes}"
        )


# --------------------------------------------------------------------------- #
# new table
# --------------------------------------------------------------------------- #
def _create_favorites_table() -> None:
    # S5: DROP + CREATE. The new table starts empty by construction, so no
    # batch_alter_table dance (and no copy that could carry an owner).
    op.create_table(
        FAVORITES_TABLE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("owner_id", sa.String(36), nullable=False),
        sa.Column(
            "track_id",
            sa.String(64),
            sa.ForeignKey("unified_tracks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.String(280), nullable=True),
        sa.UniqueConstraint("owner_id", "track_id", name="uq_favorites_owner_track"),
    )
    op.create_index("ix_favorites_owner_created", FAVORITES_TABLE, ["owner_id", "created_at"])


def _drop_stale_batch_temp() -> None:
    """Remove the shadow table a previous failed batch rebuild can leave behind.

    SQLite batch operations create ``_alembic_tmp_<table>``; if the rebuild
    aborts, the shadow table survives and the next attempt fails with a
    confusing "table already exists" error.
    """
    if "_alembic_tmp_user_favorites" in _table_names():
        op.execute("DROP TABLE _alembic_tmp_user_favorites")


def _assert_no_duplicate_favourites() -> None:
    """S12-style pre-flight: duplicates must abort before any rebuild starts."""
    duplicates = _rows(
        f"SELECT owner_id, track_id, COUNT(*) FROM {FAVORITES_TABLE} "
        "GROUP BY owner_id, track_id HAVING COUNT(*) > 1 LIMIT 5"
    )
    if duplicates:
        sample = [(row[0], row[1], row[2]) for row in duplicates]
        _fail(
            f"{FAVORITES_TABLE} holds duplicate (owner_id, track_id) pairs, e.g. {sample}; "
            "the uniqueness constraint cannot be added without losing data"
        )


def _ensure_favorites_indexes() -> None:
    """Idempotent: also covers a database where 0001 already built the new table."""
    existing = {
        index["name"]
        for index in sa.inspect(_bind()).get_indexes(FAVORITES_TABLE)
    }
    if "ix_favorites_owner_created" not in existing:
        op.create_index("ix_favorites_owner_created", FAVORITES_TABLE, ["owner_id", "created_at"])
    unique_constraints = {
        constraint["name"]
        for constraint in sa.inspect(_bind()).get_unique_constraints(FAVORITES_TABLE)
    }
    if "uq_favorites_owner_track" not in unique_constraints:
        # Refuse before SQLite builds a shadow table, so a rejected upgrade leaves
        # the database exactly as it was found.
        _assert_no_duplicate_favourites()
        _drop_stale_batch_temp()
        try:
            with op.batch_alter_table(FAVORITES_TABLE) as batch:
                batch.create_unique_constraint(
                    "uq_favorites_owner_track", ["owner_id", "track_id"]
                )
        except Exception:
            _drop_stale_batch_temp()
            raise


def _assert_new_table_empty() -> None:
    count = int(_scalar(f"SELECT COUNT(*) FROM {FAVORITES_TABLE}") or 0)
    if count:
        _fail(
            f"{FAVORITES_TABLE} should start empty but holds {count} row(s); "
            "no legacy favourite may be attributed to a user"
        )


# --------------------------------------------------------------------------- #
# S7/S13 - database-wide referential integrity
# --------------------------------------------------------------------------- #
def _assert_foreign_keys_clean() -> None:
    violations = _rows("PRAGMA foreign_key_check")
    if violations:
        sample = violations[:5]
        _fail(f"PRAGMA foreign_key_check reported {len(violations)} violation(s): {sample}")


# --------------------------------------------------------------------------- #
# entry points
# --------------------------------------------------------------------------- #
def upgrade() -> None:
    state = _classify_favorites()

    if state == "new":
        # Starting point B: 0001 already created the current shape. Nothing to
        # archive, nothing to drop, nothing to attribute.
        _ensure_favorites_indexes()
        _assert_new_table_empty()
        _assert_foreign_keys_clean()
        return

    # Starting point A: the legacy singleton table.
    _assert_droppable(FAVORITES_TABLE)
    _ensure_archive_table()
    _archive_rows()
    _verify_archive()

    op.drop_table(FAVORITES_TABLE)
    _create_favorites_table()
    _assert_new_table_empty()
    _assert_foreign_keys_clean()


def downgrade() -> None:
    """Restore the legacy *shape*, never the legacy data.

    The archive is deliberately left untouched and is not copied back: the legacy
    table cannot express an owner, so "restoring" would either resurrect a global
    singleton or silently discard the owner of every current favourite. This
    downgrade is therefore lossy for user data and must not be used to recover a
    failed upgrade - restore the pre-migration backup instead.
    """
    if FAVORITES_TABLE in _table_names() and set(_columns(FAVORITES_TABLE)) != LEGACY_COLUMNS:
        op.drop_table(FAVORITES_TABLE)
        op.create_table(
            FAVORITES_TABLE,
            sa.Column(
                "track_id",
                sa.String(64),
                sa.ForeignKey("unified_tracks.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("note", sa.String(280), nullable=True),
        )
    if _table_names() & {ARCHIVE_TABLE}:
        # Kept on purpose: unclaimed history must remain recoverable by hand.
        pass
    _assert_foreign_keys_clean()
