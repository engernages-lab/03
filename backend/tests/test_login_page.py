"""Browser login page (R.4.3 B1).

The SPA has no login UI, so a personal trial in a browser would otherwise be
impossible: every API call answers 401 and there is nowhere to type a password.
These tests drive the server-rendered ``/login`` form end to end, including the
access-gate interaction (the page and its POST must not require the shared gate
credential, otherwise a fresh browser could never reach it).
"""

from __future__ import annotations

import pytest


@pytest.fixture()
def login_app(tmp_path, monkeypatch):
    """Hardened-ish app: authentication required and the access gate on."""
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
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_MODE", "basic")
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_USER", "gate")
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_PASSWORD", "gate-password")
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
    auth_module.create_user(session, "owner", "owner-password-9", display_name="Owner")
    session.close()

    yield {"client": client, "login": "/login", "gate": ("gate", "gate-password")}
    client.close()
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()


def test_login_page_is_reachable_without_the_gate_credential(login_app):
    response = login_app["client"].get("/login")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/html")
    assert 'name="username"' in response.text and 'name="password"' in response.text
    # a password typed into the form must never be echoed back
    assert "owner-password-9" not in response.text


def test_spa_and_api_still_require_the_gate(login_app):
    """Only the login page is exempt; everything else stays behind the gate."""
    client = login_app["client"]
    for path in ("/api/v1/documents", "/api/v1/audio/assets"):
        assert client.get(path).status_code == 401, path


def test_wrong_password_does_not_set_a_session(login_app):
    client = login_app["client"]
    response = client.post(
        "/login", data={"username": "owner", "password": "wrong-password"}, follow_redirects=False
    )
    assert response.status_code == 401
    assert "用户名或密码错误" in response.text
    assert "ps_session" not in response.cookies


def test_unknown_user_looks_identical_to_a_wrong_password(login_app):
    client = login_app["client"]
    response = client.post(
        "/login", data={"username": "nobody", "password": "whatever"}, follow_redirects=False
    )
    assert response.status_code == 401
    assert "用户名或密码错误" in response.text


def test_successful_login_redirects_and_the_session_works(login_app):
    client = login_app["client"]
    response = client.post(
        "/login", data={"username": "owner", "password": "owner-password-9"}, follow_redirects=False
    )
    assert response.status_code == 303
    assert response.headers["location"] == "/"
    assert "ps_session" in response.cookies

    # the cookie the browser now holds is enough for the SPA to use the API
    # the gate is a second wall (HTTP Basic -> browser prompt), the cookie is identity
    documents = client.get("/api/v1/documents", auth=login_app["gate"])
    assert documents.status_code == 200, documents.text
    assert documents.json()["total"] == 0

    me = client.get("/api/v1/auth/me", auth=login_app["gate"])
    assert me.status_code == 200
    assert me.json()["username"] == "owner"


def test_logout_page_flow_revokes_the_cookie_session(login_app):
    client = login_app["client"]
    gate = login_app["gate"]
    client.post("/login", data={"username": "owner", "password": "owner-password-9"})
    assert client.get("/api/v1/documents", auth=gate).status_code == 200

    assert client.post("/api/v1/auth/logout", auth=gate).status_code == 204
    after = client.get("/api/v1/documents", auth=gate)
    assert after.status_code in {401, 403}
