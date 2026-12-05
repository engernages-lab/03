"""R.4.3.2.3-Final security preflight: credential precedence, logout, notation/MIDI isolation.

Every case is an HTTP request against a real application instance backed by a
throwaway SQLite file. Two users are provisioned and their raw session tokens are
used directly, so each row of the precedence matrix can be constructed exactly.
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


def _boot(tmp_path, monkeypatch, *, gate_mode: str = "off"):
    from app.core import config as config_module
    from app.core import db as db_module

    root = tmp_path / "app-data"
    storage = root / "storage"
    for sub in ("audio", "midi", "uploads", "artwork"):
        (storage / sub).mkdir(parents=True)

    monkeypatch.setenv("POCKETSCORE_ENVIRONMENT", "test")
    monkeypatch.setenv("POCKETSCORE_AUTH_MODE", "required")
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_MODE", gate_mode)
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_TOKEN", "GATE-SHARED-TOKEN")
    monkeypatch.setenv("POCKETSCORE_DATABASE_URL", f"sqlite:///{(root / 'app.db').as_posix()}")
    monkeypatch.setenv("POCKETSCORE_STORAGE_DIR", str(storage))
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
    alice = auth_module.create_user(session, "alice", "alice-password-1")
    bob = auth_module.create_user(session, "bob", "bob-password-1")
    ids = {"alice": alice.id, "bob": bob.id}
    tokens = {
        "alice": auth_module.start_session(session, alice)[0],
        "bob": auth_module.start_session(session, bob)[0],
    }
    session.close()
    return {"client": client, "ids": ids, "tokens": tokens, "storage": storage}


@pytest.fixture()
def gate_off(tmp_path, monkeypatch):
    ctx = _boot(tmp_path, monkeypatch, gate_mode="off")
    yield ctx
    ctx["client"].close()


@pytest.fixture()
def gate_token(tmp_path, monkeypatch):
    ctx = _boot(tmp_path, monkeypatch, gate_mode="token")
    yield ctx
    ctx["client"].close()


def _whoami(ctx, *, bearer=None, cookie=None, extra=None):
    headers = dict(extra or {})
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"
    cookies = {"ps_session": cookie} if cookie else {}
    response = ctx["client"].get("/api/v1/auth/me", headers=headers, cookies=cookies)
    if response.status_code != 200:
        return response.status_code
    return response.json()["username"]


# ------------------------------------------------------------------ B1 matrix


def test_precedence_matrix(gate_off):
    tokens = gate_off["tokens"]
    # no credential at all -> unauthenticated
    assert _whoami(gate_off) == 401
    # cookie only
    assert _whoami(gate_off, cookie=tokens["alice"]) == "alice"
    assert _whoami(gate_off, cookie=tokens["bob"]) == "bob"
    # bearer only
    assert _whoami(gate_off, bearer=tokens["alice"]) == "alice"
    assert _whoami(gate_off, bearer=tokens["bob"]) == "bob"
    # both -> the explicit bearer wins (a script naming a session states intent)
    assert _whoami(gate_off, bearer=tokens["alice"], cookie=tokens["bob"]) == "alice"
    assert _whoami(gate_off, bearer=tokens["bob"], cookie=tokens["alice"]) == "bob"
    # invalid bearer -> documented fallback to the cookie
    assert _whoami(gate_off, bearer="not-a-session", cookie=tokens["alice"]) == "alice"
    # both invalid -> unauthenticated, never anonymous-with-access
    assert _whoami(gate_off, bearer="nope", cookie="also-nope") == 401


def test_gate_token_is_never_a_user_identity(gate_token):
    tokens = gate_token["tokens"]
    ctx = gate_token
    # the shared gate credential alone must not identify anybody
    response = ctx["client"].get(
        "/api/v1/auth/me", headers={"Authorization": "Bearer GATE-SHARED-TOKEN"}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AUTH_REQUIRED"
    # gate credential + real session cookie -> the cookie identifies the user
    assert _whoami(ctx, bearer="GATE-SHARED-TOKEN", cookie=tokens["alice"]) == "alice"
    assert _whoami(ctx, bearer="GATE-SHARED-TOKEN", cookie=tokens["bob"]) == "bob"
    # and a wrong gate credential is still refused by the gate itself
    assert _whoami(ctx, bearer="WRONG-GATE", cookie=tokens["alice"]) == 401


def test_forged_identity_headers_are_ignored(gate_off):
    tokens = gate_off["tokens"]
    ctx = gate_off
    forged = {"X-User-Id": ctx["ids"]["bob"], "X-Owner-Id": ctx["ids"]["bob"]}
    # alice's session + bob's id in headers -> still alice
    assert _whoami(ctx, cookie=tokens["alice"], extra=forged) == "alice"
    # no session at all + forged headers -> unauthenticated
    assert _whoami(ctx, extra=forged) == 401


def test_authentication_failures_leak_nothing(gate_off):
    tokens = gate_off["tokens"]
    response = gate_off["client"].get("/api/v1/auth/me", cookies={"ps_session": "bogus"})
    body = response.text
    assert response.status_code == 401
    assert "alice" not in body and "bob" not in body
    assert tokens["alice"] not in body and tokens["bob"] not in body
    assert "Traceback" not in body and "ps_session=" not in body


# ------------------------------------------------------------------- C logout


def test_logout_revokes_the_session_server_side(gate_off):
    ctx = gate_off
    token = ctx["tokens"]["alice"]
    assert _whoami(ctx, cookie=token) == "alice"

    response = ctx["client"].post(
        "/api/v1/auth/logout", headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 204
    # replaying the captured token must fail: the row is revoked, not just
    # forgotten by the client
    assert _whoami(ctx, cookie=token) == 401
    assert _whoami(ctx, bearer=token) == 401
    assert token not in response.text


def test_logout_does_not_touch_other_users(gate_off):
    ctx = gate_off
    alice, bob = ctx["tokens"]["alice"], ctx["tokens"]["bob"]
    ctx["client"].post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {alice}"})
    assert _whoami(ctx, cookie=bob) == "bob"
    # an invalid token must not revoke anything either
    ctx["client"].post("/api/v1/auth/logout", headers={"Authorization": "Bearer bogus"})
    assert _whoami(ctx, cookie=bob) == "bob"


def test_deactivated_user_is_rejected_immediately(gate_off):
    from app.core import auth as auth_module
    from app.core.db import get_session_factory

    ctx = gate_off
    token = ctx["tokens"]["bob"]
    assert _whoami(ctx, cookie=token) == "bob"
    session = get_session_factory()()
    auth_module.set_active(session, ctx["ids"]["bob"], False)
    session.close()
    assert _whoami(ctx, cookie=token) == 401


# --------------------------------------------------- D notation / MIDI isolation

NOTATION_PATHS = (
    "/api/v1/notation/{id}/grid",
    "/api/v1/notation/{id}/jianpu",
    "/api/v1/notation/{id}/both",
    "/api/v1/notation/{id}/grid.svg",
    "/api/v1/notation/{id}/jianpu.txt",
    "/api/v1/midi/{id}/export",
)


def _create_document(ctx, token: str, title: str) -> str:
    response = ctx["client"].post(
        "/api/v1/documents",
        json={"title": title},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 201, response.text
    return response.json()["document_id"]


def test_notation_and_midi_are_owner_scoped(gate_off):
    ctx = gate_off
    alice, bob = ctx["tokens"]["alice"], ctx["tokens"]["bob"]
    doc_a = _create_document(ctx, alice, "Alice 的谱面")
    doc_b = _create_document(ctx, bob, "Bob 的谱面")

    for template in NOTATION_PATHS:
        own_a = ctx["client"].get(
            template.format(id=doc_a), headers={"Authorization": f"Bearer {alice}"}
        )
        own_b = ctx["client"].get(
            template.format(id=doc_b), headers={"Authorization": f"Bearer {bob}"}
        )
        assert own_a.status_code == 200, (template, own_a.status_code, own_a.text[:120])
        assert own_b.status_code == 200, (template, own_b.status_code, own_b.text[:120])

        cross_a = ctx["client"].get(
            template.format(id=doc_b), headers={"Authorization": f"Bearer {alice}"}
        )
        cross_b = ctx["client"].get(
            template.format(id=doc_a), headers={"Authorization": f"Bearer {bob}"}
        )
        assert cross_a.status_code == 404, (template, "alice->bob", cross_a.status_code)
        assert cross_b.status_code == 404, (template, "bob->alice", cross_b.status_code)
        # nothing of the other user's document may appear in a cross-user body
        assert "Alice 的谱面" not in cross_a.text
        assert "Bob 的谱面" not in cross_b.text


def test_document_crud_is_owner_scoped(gate_off):
    ctx = gate_off
    alice, bob = ctx["tokens"]["alice"], ctx["tokens"]["bob"]
    doc_a = _create_document(ctx, alice, "Alice 的谱面")
    auth_a = {"Authorization": f"Bearer {alice}"}
    auth_b = {"Authorization": f"Bearer {bob}"}
    client = ctx["client"]

    assert client.get(f"/api/v1/documents/{doc_a}", headers=auth_b).status_code == 404
    assert client.patch(
        f"/api/v1/documents/{doc_a}", json={"title": "hijacked"}, headers=auth_b
    ).status_code == 404
    assert client.delete(f"/api/v1/documents/{doc_a}", headers=auth_b).status_code == 404
    assert client.get(f"/api/v1/documents/{doc_a}", headers=auth_a).status_code == 200
    assert client.get("/api/v1/documents", headers=auth_b).json()["total"] == 0


def test_unowned_legacy_rows_are_not_claimable(gate_off):
    """A document with owner_id NULL must not become visible to anybody."""
    from app.core.db import get_session_factory
    from app.models.music import MusicDocumentRecord
    from app.schemas.keyboard import default_layout
    from app.schemas.music_document import empty_document
    from app.services.music_document import repository

    ctx = gate_off
    session = get_session_factory()()
    document = empty_document(title="无人认领的历史谱面", keyboard_layout=default_layout())
    repository.save_document(session, document)  # no owner given, auth enforced
    record = session.get(MusicDocumentRecord, document.document_id)
    record.owner_id = None
    session.commit()
    legacy_id = document.document_id
    session.close()

    for who in ("alice", "bob"):
        headers = {"Authorization": f"Bearer {ctx['tokens'][who]}"}
        assert ctx["client"].get(f"/api/v1/documents/{legacy_id}", headers=headers).status_code == 404
        assert ctx["client"].get(
            f"/api/v1/notation/{legacy_id}/both", headers=headers
        ).status_code == 404
        assert ctx["client"].get(f"/api/v1/midi/{legacy_id}/export", headers=headers).status_code == 404


def test_static_prefix_cannot_reach_midi_or_documents(gate_off, tmp_path):
    ctx = gate_off
    midi_file = ctx["storage"] / "midi" / "secret.mid"
    midi_file.parent.mkdir(parents=True, exist_ok=True)
    midi_file.write_bytes(b"MThd-secret")
    for path in ("/static/midi/secret.mid", "/static/audio/ab/x.wav"):
        response = ctx["client"].get(path)
        assert response.status_code != 200, path
        assert b"MThd-secret" not in response.content
