"""Dual-user isolation matrix (R.4.3 B4).

Two users, A and B, exist in one instance with authentication **enforced**. The
matrix below is the personal-trial gate: any single cross-user success is a P0
failure, so each case asserts the exact negative outcome instead of "no crash".

Covered operations: read, modify, delete and download — for audio assets, music
documents (score data) and transcription jobs, plus the `/static` bypass, the
unauthenticated case, logout and account deactivation.
"""

from __future__ import annotations

import io
import struct
import wave

import pytest


def _wav(seconds: float = 0.2, rate: int = 8000) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"".join(struct.pack("<h", 1200) for _ in range(int(seconds * rate))))
    return buffer.getvalue()


@pytest.fixture()
def two_users(tmp_path, monkeypatch):
    """One app instance, authentication required, two accounts A and B."""
    from app.core import config as config_module
    from app.core import db as db_module

    root = tmp_path / "app-data"
    storage = root / "storage"
    for sub in ("audio", "midi", "uploads", "artwork"):
        (storage / sub).mkdir(parents=True)

    monkeypatch.setenv("POCKETSCORE_ENVIRONMENT", "test")
    monkeypatch.setenv("POCKETSCORE_AUTH_MODE", "required")
    monkeypatch.setenv("POCKETSCORE_DATABASE_URL", f"sqlite:///{(root / 'pocketscore.db').as_posix()}")
    monkeypatch.setenv("POCKETSCORE_STORAGE_DIR", str(storage))
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_MODE", "off")
    monkeypatch.setenv("POCKETSCORE_MODEL_PRELOAD", "false")
    monkeypatch.setenv("POCKETSCORE_RATE_LIMIT_ENABLED", "false")
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()

    from app.core import auth as auth_module
    from app.core.db import get_session_factory, init_db

    init_db()

    from fastapi.testclient import TestClient

    from app.main import create_app

    client = TestClient(create_app())

    session = get_session_factory()()
    user_a = auth_module.create_user(session, "alice", "alice-password-1", display_name="Alice")
    user_b = auth_module.create_user(session, "bob", "bob-password-1", display_name="Bob")
    ids = {"a": user_a.id, "b": user_b.id}
    session.close()

    def login(username: str, password: str) -> dict:
        response = client.post("/api/v1/auth/login", json={"username": username, "password": password})
        assert response.status_code == 200, response.text
        return {"Authorization": f"Bearer {response.json()['token']}"}

    headers_a = login("alice", "alice-password-1")
    headers_b = login("bob", "bob-password-1")

    yield {
        "client": client,
        "storage": storage,
        "ids": ids,
        "a": headers_a,
        "b": headers_b,
        "login": login,
        "session_factory": lambda: get_session_factory()(),
    }
    client.close()
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()


def _upload_asset(ctx, headers) -> dict:
    response = ctx["client"].post(
        "/api/v1/audio/upload",
        files={"file": ("song.wav", _wav(), "audio/wav")},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _create_document(ctx, headers, title: str) -> dict:
    response = ctx["client"].post(
        "/api/v1/documents", json={"title": title}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


# ---------------------------------------------------------------- 1 & 2: own reads


def test_each_user_reads_their_own_audio(two_users):
    asset_a = _upload_asset(two_users, two_users["a"])
    asset_b = _upload_asset(two_users, two_users["b"])

    assert two_users["client"].get(
        f"/api/v1/audio/assets/{asset_a['asset_id']}", headers=two_users["a"]
    ).status_code == 200
    assert two_users["client"].get(
        f"/api/v1/audio/assets/{asset_b['asset_id']}", headers=two_users["b"]
    ).status_code == 200

    # listing is scoped: A sees exactly one asset, its own
    listing = two_users["client"].get("/api/v1/audio/assets", headers=two_users["a"]).json()
    assert [item["asset_id"] for item in listing["items"]] == [asset_a["asset_id"]]


# ---------------------------------------------------------------- 3: cross read


def test_a_cannot_read_b_audio(two_users):
    asset_b = _upload_asset(two_users, two_users["b"])
    client = two_users["client"]

    for path in (
        f"/api/v1/audio/assets/{asset_b['asset_id']}",
        f"/api/v1/audio/assets/{asset_b['asset_id']}/stream",
        f"/api/v1/audio/assets/{asset_b['asset_id']}/waveform",
    ):
        response = client.get(path, headers=two_users["a"])
        assert response.status_code == 404, (path, response.status_code, response.text[:200])
        assert b"RIFF" not in response.content

    listing = client.get("/api/v1/audio/assets", headers=two_users["a"]).json()
    assert listing["total"] == 0
    assert all(item["asset_id"] != asset_b["asset_id"] for item in listing["items"])


# ---------------------------------------------------------------- 4: download


def test_a_cannot_download_b_export(two_users):
    document_b = _create_document(two_users, two_users["b"], "Bob 的谱面")
    client = two_users["client"]

    for suffix in ("/export", "/export?format=pocket", "/summary"):
        response = client.get(
            f"/api/v1/documents/{document_b['document_id']}{suffix}", headers=two_users["a"]
        )
        assert response.status_code == 404, (suffix, response.status_code, response.text[:200])
        assert "Bob 的谱面" not in response.text


# ---------------------------------------------------------------- 5: read/modify documents


def test_a_cannot_read_or_modify_b_document(two_users):
    document_b = _create_document(two_users, two_users["b"], "Bob 的谱面")
    document_id = document_b["document_id"]
    client = two_users["client"]

    assert client.get(f"/api/v1/documents/{document_id}", headers=two_users["a"]).status_code == 404
    assert client.patch(
        f"/api/v1/documents/{document_id}", json={"title": "被 A 改了"}, headers=two_users["a"]
    ).status_code == 404
    assert client.put(
        f"/api/v1/documents/{document_id}", json=document_b, headers=two_users["a"]
    ).status_code == 404
    assert client.post(
        f"/api/v1/documents/{document_id}/edits",
        json={"operations": [{"kind": "delete_event", "event_id": "nope"}]},
        headers=two_users["a"],
    ).status_code in {404, 422}

    # B's document is untouched and still B's
    still = client.get(f"/api/v1/documents/{document_id}", headers=two_users["b"])
    assert still.status_code == 200
    assert still.json()["title"] == "Bob 的谱面"

    listing = client.get("/api/v1/documents", headers=two_users["a"]).json()
    assert listing["total"] == 0


# ---------------------------------------------------------------- 6: delete


def test_a_cannot_delete_b_resources(two_users):
    asset_b = _upload_asset(two_users, two_users["b"])
    document_b = _create_document(two_users, two_users["b"], "Bob 的谱面")
    client = two_users["client"]

    assert client.delete(
        f"/api/v1/documents/{document_b['document_id']}", headers=two_users["a"]
    ).status_code == 404
    assert client.delete(
        f"/api/v1/audio/assets/{asset_b['asset_id']}", headers=two_users["a"]
    ).status_code == 404

    # both survive for their owner
    assert client.get(
        f"/api/v1/documents/{document_b['document_id']}", headers=two_users["b"]
    ).status_code == 200
    assert client.get(
        f"/api/v1/audio/assets/{asset_b['asset_id']}", headers=two_users["b"]
    ).status_code == 200


# ---------------------------------------------------------------- transcription jobs


def test_a_cannot_touch_b_transcription_job(two_users):
    asset_b = _upload_asset(two_users, two_users["b"])
    client = two_users["client"]

    created = client.post(
        "/api/v1/transcription/jobs",
        json={"asset_id": asset_b["asset_id"]},
        headers=two_users["a"],
    )
    # A cannot even create a job over B's audio
    assert created.status_code == 404, created.text

    job_b = client.post(
        "/api/v1/transcription/jobs",
        json={"asset_id": asset_b["asset_id"]},
        headers=two_users["b"],
    )
    assert job_b.status_code == 201, job_b.text
    job_id = job_b.json()["job_id"]

    assert client.get(f"/api/v1/transcription/jobs/{job_id}", headers=two_users["a"]).status_code == 404
    assert client.post(
        f"/api/v1/transcription/jobs/{job_id}/cancel", headers=two_users["a"]
    ).status_code == 404
    assert client.post(
        f"/api/v1/transcription/jobs/{job_id}/run", headers=two_users["a"]
    ).status_code == 404

    listing = client.get("/api/v1/transcription/jobs", headers=two_users["a"]).json()
    assert all(item["job_id"] != job_id for item in listing["items"])


# ---------------------------------------------------------------- 7: unauthenticated


def test_unauthenticated_requests_are_refused(two_users):
    asset_b = _upload_asset(two_users, two_users["b"])
    client = two_users["client"]
    # The fixture logs in through this client, so it still holds a session
    # cookie; "unauthenticated" means no cookie and no header at all.
    client.cookies.clear()

    for path in (
        "/api/v1/audio/assets",
        f"/api/v1/audio/assets/{asset_b['asset_id']}",
        f"/api/v1/audio/assets/{asset_b['asset_id']}/stream",
        "/api/v1/documents",
        "/api/v1/transcription/jobs",
    ):
        response = client.get(path)
        assert response.status_code in {401, 403}, (path, response.status_code)

    assert client.get(f"/api/v1/audio/assets/{asset_b['asset_id']}/stream").status_code != 200


def test_forged_user_header_cannot_impersonate(two_users):
    """A header naming another user must not be honoured: identity comes from the token."""
    asset_b = _upload_asset(two_users, two_users["b"])
    response = two_users["client"].get(
        f"/api/v1/audio/assets/{asset_b['asset_id']}",
        headers={**two_users["a"], "X-User-Id": two_users["ids"]["b"], "X-Owner-Id": two_users["ids"]["b"]},
    )
    assert response.status_code == 404


# ---------------------------------------------------------------- 8: logout / disabled


def test_logout_revokes_the_session(two_users):
    client = two_users["client"]
    headers = two_users["login"]("alice", "alice-password-1")

    assert client.get("/api/v1/documents", headers=headers).status_code == 200
    assert client.post("/api/v1/auth/logout", headers=headers).status_code == 204
    after = client.get("/api/v1/documents", headers=headers)
    assert after.status_code in {401, 403}, after.status_code


def test_deactivated_user_loses_access_immediately(two_users):
    from app.core import auth as auth_module

    client = two_users["client"]
    headers = two_users["login"]("alice", "alice-password-1")
    assert client.get("/api/v1/documents", headers=headers).status_code == 200

    session = two_users["session_factory"]()
    auth_module.set_active(session, two_users["ids"]["a"], False)
    session.close()

    assert client.get("/api/v1/documents", headers=headers).status_code in {401, 403}
    # and cannot log in again
    assert client.post(
        "/api/v1/auth/login", json={"username": "alice", "password": "alice-password-1"}
    ).status_code == 401


# ---------------------------------------------------------------- 9: /static bypass


def test_static_path_cannot_bypass_ownership(two_users):
    asset_b = _upload_asset(two_users, two_users["b"])

    from app.models.audio import AudioAssetRecord

    session = two_users["session_factory"]()
    record = session.get(AudioAssetRecord, asset_b["asset_id"])
    relative = record.stored_path
    session.close()

    # the private file is not reachable under /static at all, for anyone
    response = two_users["client"].get(f"/static/{relative}")
    assert response.status_code != 200
    assert b"RIFF" not in response.content


# ---------------------------------------------------------------- password hygiene


def test_passwords_are_not_stored_in_clear(two_users):
    from app.models.user import UserRecord

    session = two_users["session_factory"]()
    user = session.get(UserRecord, two_users["ids"]["a"])
    assert "alice-password-1" not in user.password_hash
    assert user.password_hash.startswith("pbkdf2_sha256$")
    session.close()


def test_session_tokens_are_not_stored_in_clear(two_users):
    from app.models.user import AuthSessionRecord

    session = two_users["session_factory"]()
    raw_token = two_users["a"]["Authorization"].split(" ", 1)[1]
    rows = session.query(AuthSessionRecord).all()
    assert rows, "a login must create a session row"
    assert all(row.id != raw_token for row in rows)
    session.close()
