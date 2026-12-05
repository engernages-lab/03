"""Add users, auth sessions and resource ownership (R.4.3 B1/B2).

Revision ID: 0003_users_and_ownership
Revises: 0002_event_confidence

Everything here is additive: two new tables plus a nullable ``owner_id`` column
(with its index) on the four resource tables. Nothing is dropped, renamed or
retyped, and existing rows keep working with ``owner_id = NULL`` - which, once
authentication is required, means "not attributable" and therefore invisible
rather than public.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0003_users_and_ownership"
down_revision = "0002_event_confidence"
branch_labels = None
depends_on = None

OWNED_TABLES = (
    "audio_assets",
    "music_documents",
    "music_sources",
    "transcription_jobs",
)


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


def upgrade() -> None:
    bind = op.get_bind()

    # ``create_all`` covers a fresh database; these guards keep existing
    # installations (and a re-run) consistent without dropping anything.
    if not _has_table("users"):
        op.create_table(
            "users",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("username", sa.String(64), nullable=False),
            sa.Column("display_name", sa.String(120), nullable=False, server_default=""),
            sa.Column("password_hash", sa.String(255), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("is_admin", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("failed_login_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_users_username", "users", ["username"], unique=True)

    if not _has_table("auth_sessions"):
        op.create_table(
            "auth_sessions",
            sa.Column("id", sa.String(64), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_auth_sessions_user", "auth_sessions", ["user_id"])
        op.create_index("ix_auth_sessions_expires", "auth_sessions", ["expires_at"])

    del bind  # kept explicit: no raw SQL is executed above
    for table in OWNED_TABLES:
        if _has_table(table) and not _has_column(table, "owner_id"):
            op.add_column(table, sa.Column("owner_id", sa.String(36), nullable=True))
        index_name = f"ix_{table}_owner_id"
        if _has_table(table) and not _has_index(table, index_name):
            op.create_index(index_name, table, ["owner_id"])


def downgrade() -> None:
    for table in OWNED_TABLES:
        index_name = f"ix_{table}_owner_id"
        if _has_table(table) and _has_index(table, index_name):
            op.drop_index(index_name, table_name=table)
        if _has_table(table) and _has_column(table, "owner_id"):
            with op.batch_alter_table(table) as batch:
                batch.drop_column("owner_id")

    if _has_table("auth_sessions"):
        op.drop_table("auth_sessions")
    if _has_table("users"):
        op.drop_table("users")

