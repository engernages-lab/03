"""Migration 0003 compatibility against a database that already has data (R.4.3 §4).

The question this answers is not "does `alembic upgrade head` run" (that was
already checked on an empty file) but "what happens to the projects a user
already owns". The sequence is deliberately the real one:

1. build the schema at revision ``0002`` (the state of any existing install),
2. insert representative legacy rows through raw SQL - the ORM cannot be used
   here because today's models already declare ``owner_id``,
3. upgrade to ``head`` and prove every row and field survived, with
   ``owner_id IS NULL``,
4. boot the real app with authentication required and prove users A and B both
   fail to reach the legacy rows,
5. downgrade and prove nothing was destroyed on the way back.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import sqlalchemy as sa

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _alembic(db_path: Path, *args: str) -> subprocess.CompletedProcess:
    env = {
        **os.environ,
        "POCKETSCORE_ENVIRONMENT": "test",
        "POCKETSCORE_DATABASE_URL": f"sqlite:///{db_path.as_posix()}",
        "POCKETSCORE_STORAGE_DIR": str(db_path.parent / "storage"),
        "POCKETSCORE_AUTH_MODE": "off",
        "POCKETSCORE_ACCESS_GATE_MODE": "off",
    }
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
    )


LEGACY = {
    "audio_assets": (
        "audio_assets(id, filename, stored_path, mime, ext, size_bytes, duration, "
        "sample_rate, channels, bitrate, codec, checksum_sha256, artwork_path, title, "
        "artist, source_id, analysis_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            "asset-legacy-1", "old-song.mp3", "audio/ab/ab12.wav", "audio/mpeg", ".mp3",
            1024, 12.5, 44100, 2, 320, "mp3", "ab" * 32, "/static/artwork/ab12.jpg",
            "旧歌曲", "旧艺人", "src-local", json.dumps({"bpm": 120}), "2026-11-01 00:00:00",
            "2026-11-01 00:00:00",
        ),
    ),
    "music_documents": (
        "music_documents(id, schema_version, title, artist, tempo, ts_numerator, ts_denominator, "
        "key_signature, duration, keyboard_layout_id, keyboard_layout_json, notation_settings_json, "
        "source_metadata_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            "doc-legacy-1", 1, "旧谱面", "旧艺人", 120.0, 4, 4, "C", 8.0,
            "layout-pocket-1",
            json.dumps({"layout_id": "layout-pocket-1", "name": "口袋键盘", "root_note": 60,
                        "key_count": 12, "octave_span": 1, "keys": []}),
            json.dumps({"show_fingerings": True}),
            json.dumps({"kind": "midi"}),
            "2026-11-01 00:00:00", "2026-11-01 00:00:00",
        ),
    ),
    "music_sources": (
        "music_sources(id, provider, display_name, status, config_json, capabilities_json, "
        "connected_at, last_error, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (
            "src-legacy-1", "subsonic", "旧音乐服务器", "connected", "{}", "{}",
            "2026-11-01 00:00:00", None, "2026-11-01 00:00:00", "2026-11-01 00:00:00",
        ),
    ),
    "transcription_jobs": (
        "transcription_jobs(id, document_id, asset_id, track_id, source_kind, status, progress, "
        "method, confidence, events_produced, analysis_json, warnings_json, error, created_at, updated_at) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            "job-legacy-1", "doc-legacy-1", "asset-legacy-1", None, "local_upload", "completed",
            100, "basic_pitch", 0.7, 4, "{}", "[]", None,
            "2026-11-01 00:00:00", "2026-11-01 00:00:00",
        ),
    ),
}

OWNED_TABLES = ("audio_assets", "music_documents", "music_sources", "transcription_jobs")


def _seed_legacy(db_path: Path) -> None:
    engine = sa.create_engine(f"sqlite:///{db_path.as_posix()}")
    with engine.begin() as connection:
        for statement, values in LEGACY.values():
            # positional ``?`` parameters need the driver-level API in SQLAlchemy 2
            connection.exec_driver_sql("INSERT INTO " + statement, values)
    engine.dispose()


def _counts(db_path: Path) -> dict:
    engine = sa.create_engine(f"sqlite:///{db_path.as_posix()}")
    inspector = sa.inspect(engine)
    result = {}
    with engine.connect() as connection:
        for table in OWNED_TABLES:
            if inspector.has_table(table):
                result[table] = connection.execute(
                    sa.text(f"SELECT COUNT(*) FROM {table}")
                ).scalar_one()
    engine.dispose()
    return result


@pytest.fixture()
def legacy_db(tmp_path):
    db_path = tmp_path / "legacy.db"
    (tmp_path / "storage").mkdir()
    upgraded = _alembic(db_path, "upgrade", "0002_event_confidence")
    assert upgraded.returncode == 0, upgraded.stderr[-3000:]
    _seed_legacy(db_path)
    assert _counts(db_path) == {
        "audio_assets": 1,
        "music_documents": 1,
        "music_sources": 1,
        "transcription_jobs": 1,
    }
    return db_path


def test_legacy_rows_survive_the_upgrade_with_null_owner(legacy_db):
    before = _counts(legacy_db)

    result = _alembic(legacy_db, "upgrade", "head")
    assert result.returncode == 0, result.stderr[-3000:]

    # nothing lost, nothing duplicated
    assert _counts(legacy_db) == before

    engine = sa.create_engine(f"sqlite:///{legacy_db.as_posix()}")
    inspector = sa.inspect(engine)
    tables = set(inspector.get_table_names())
    assert {"users", "auth_sessions"} <= tables

    for table in OWNED_TABLES:
        columns = {column["name"] for column in inspector.get_columns(table)}
        assert "owner_id" in columns, table
        indexes = {index["name"] for index in inspector.get_indexes(table)}
        assert f"ix_{table}_owner_id" in indexes, (table, indexes)

    # legacy rows are "not attributable", never silently handed to someone
    with engine.connect() as connection:
        for table in OWNED_TABLES:
            nulls = connection.execute(
                sa.text(f"SELECT COUNT(*) FROM {table} WHERE owner_id IS NULL")
            ).scalar_one()
            assert nulls == 1, (table, nulls)

    # the payload is byte-for-byte what it was
    with engine.connect() as connection:
        title = connection.execute(
            sa.text("SELECT title FROM music_documents WHERE id='doc-legacy-1'")
        ).scalar_one()
        filename = connection.execute(
            sa.text("SELECT filename FROM audio_assets WHERE id='asset-legacy-1'")
        ).scalar_one()
        events = connection.execute(
            sa.text("SELECT events_produced FROM transcription_jobs WHERE id='job-legacy-1'")
        ).scalar_one()
    assert (title, filename, events) == ("旧谱面", "old-song.mp3", 4)
    engine.dispose()


def test_two_users_cannot_reach_legacy_rows_after_upgrade(legacy_db):
    """The important half: NULL ownership must mean "nobody", not "everybody"."""
    assert _alembic(legacy_db, "upgrade", "head").returncode == 0

    from app.core import config as config_module
    from app.core import db as db_module

    previous = {
        key: os.environ.get(key)
        for key in (
            "POCKETSCORE_ENVIRONMENT",
            "POCKETSCORE_DATABASE_URL",
            "POCKETSCORE_STORAGE_DIR",
            "POCKETSCORE_AUTH_MODE",
            "POCKETSCORE_ACCESS_GATE_MODE",
            "POCKETSCORE_RATE_LIMIT_ENABLED",
        )
    }
    os.environ["POCKETSCORE_ENVIRONMENT"] = "test"
    os.environ["POCKETSCORE_DATABASE_URL"] = f"sqlite:///{legacy_db.as_posix()}"
    os.environ["POCKETSCORE_STORAGE_DIR"] = str(legacy_db.parent / "storage")
    os.environ["POCKETSCORE_AUTH_MODE"] = "required"
    os.environ["POCKETSCORE_ACCESS_GATE_MODE"] = "off"
    os.environ["POCKETSCORE_RATE_LIMIT_ENABLED"] = "false"
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()

    try:
        from fastapi.testclient import TestClient

        from app.core import auth as auth_module
        from app.core.db import get_session_factory
        from app.main import create_app

        client = TestClient(create_app())
        session = get_session_factory()()
        auth_module.create_user(session, "alice", "alice-password-1")
        auth_module.create_user(session, "bob", "bob-password-1")
        session.close()

        def login(username: str, password: str) -> dict:
            response = client.post(
                "/api/v1/auth/login", json={"username": username, "password": password}
            )
            assert response.status_code == 200, response.text
            return {"Authorization": f"Bearer {response.json()['token']}"}

        headers_a = login("alice", "alice-password-1")
        headers_b = login("bob", "bob-password-1")

        for headers in (headers_a, headers_b):
            assert client.get("/api/v1/audio/assets/asset-legacy-1", headers=headers).status_code == 404
            assert client.get("/api/v1/documents/doc-legacy-1", headers=headers).status_code == 404
            assert client.get(
                "/api/v1/transcription/jobs/job-legacy-1", headers=headers
            ).status_code == 404
            assert client.get("/api/v1/audio/assets", headers=headers).json()["total"] == 0
            assert client.get("/api/v1/documents", headers=headers).json()["total"] == 0
            assert client.get(
                "/api/v1/transcription/jobs", headers=headers
            ).json()["items"] == []

        # the rows themselves are still there - invisible, not deleted
        assert _counts(legacy_db) == {
            "audio_assets": 1,
            "music_documents": 1,
            "music_sources": 1,
            "transcription_jobs": 1,
        }
        client.close()
    finally:
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        config_module.get_settings.cache_clear()
        db_module.dispose_engine()


def test_downgrade_keeps_the_legacy_data(legacy_db):
    assert _alembic(legacy_db, "upgrade", "head").returncode == 0

    result = _alembic(legacy_db, "downgrade", "0002_event_confidence")
    assert result.returncode == 0, result.stderr[-3000:]

    engine = sa.create_engine(f"sqlite:///{legacy_db.as_posix()}")
    inspector = sa.inspect(engine)
    tables = set(inspector.get_table_names())
    assert "users" not in tables and "auth_sessions" not in tables
    for table in OWNED_TABLES:
        assert "owner_id" not in {column["name"] for column in inspector.get_columns(table)}
    engine.dispose()

    # users and sessions are gone; the projects they owned are untouched
    assert _counts(legacy_db) == {
        "audio_assets": 1,
        "music_documents": 1,
        "music_sources": 1,
        "transcription_jobs": 1,
    }


def test_upgrade_is_idempotent_on_an_already_migrated_database(legacy_db):
    assert _alembic(legacy_db, "upgrade", "head").returncode == 0
    # a second run must be a no-op, not an error (redeploys re-run migrations)
    again = _alembic(legacy_db, "upgrade", "head")
    assert again.returncode == 0, again.stderr[-2000:]
    assert _counts(legacy_db)["audio_assets"] == 1
