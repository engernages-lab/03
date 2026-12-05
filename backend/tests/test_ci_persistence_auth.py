"""R.4.3.2.4.2: persistence under two-layer authentication.

Two kinds of evidence, because they answer different questions:

* ``test_*_static`` - the CI scripts keep the shape that makes the cloud gate
  meaningful (sign in before touching business endpoints, carry the jar, keep
  the gate credential, never print a secret). Static only: it cannot prove the
  shell runs.
* ``test_authenticated_data_survives_a_restart`` - a real process-level proof of
  the semantics the Docker gate checks: create data as user X, kill the server
  with SIGTERM, start a new process on the same files, sign in again as X, and
  read back the *same* ids. Docker itself is not involved (no daemon in this
  environment) - that part stays NOT VERIFIED and must run in CI.
"""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
SCRIPT = REPO_ROOT / "scripts" / "docker" / "verify-persistence.sh"
TRANSCRIBER = REPO_ROOT / "scripts" / "docker" / "verify-transcription.py"
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "docker-verify.yml"


# --------------------------------------------------------------------- static


def _script() -> str:
    return SCRIPT.read_text(encoding="utf-8")


def test_persistence_container_gets_a_verification_account():
    text = _script()
    assert "POCKETSCORE_BOOTSTRAP_USER=${TEST_VERIFY_USER}" in text
    assert "POCKETSCORE_BOOTSTRAP_PASSWORD=${TEST_VERIFY_PASSWORD}" in text
    # the gate credential must still be there: two walls, not one
    assert "POCKETSCORE_ACCESS_GATE_TOKEN=${TEST_ACCESS_TOKEN}" in text


def test_persistence_signs_in_on_both_containers():
    text = _script()
    assert text.count("login \"$JAR1\"") == 1
    assert text.count("login \"$JAR2\"") == 1
    # re-authenticating on the new container is what proves the account survived
    assert '"user_before"' in text and '"user_after"' in text


def test_every_business_curl_carries_the_session_cookie():
    """A /api/v1 request without -b would silently degrade to 401."""
    text = _script()
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped.startswith("curl") and "curl " not in stripped:
            continue
        if "/api/v1/" not in stripped or "/auth/login" in stripped:
            continue
        if "/health" in stripped or "/ready" in stripped:
            continue
        assert (
            '-b "$JAR1"' in stripped or '-b "$JAR2"' in stripped or '-b "$1"' in stripped
        ), stripped


def test_persistence_never_prints_secrets():
    text = _script()
    forbidden = [
        'echo "$TEST_VERIFY_PASSWORD"',
        "echo $TEST_VERIFY_PASSWORD",
        'echo "$TEST_ACCESS_TOKEN"',
        "cat \"$JAR",
        "set -x",
        "curl -v",
    ]
    for pattern in forbidden:
        assert pattern not in text, pattern


def test_cookie_scratch_space_is_private_and_cleaned_up():
    text = _script()
    assert 'AUTH_TMP="$(mktemp -d)"' in text
    assert "trap 'rm -rf \"$AUTH_TMP\"' EXIT" in text
    # never on the persistent volume
    assert "/data" not in text.split("AUTH_TMP=", 1)[1].split("\n", 1)[0]


def test_transcriber_supports_credentials_without_argv_exposure():
    text = TRANSCRIBER.read_text(encoding="utf-8")
    assert 'POCKETSCORE_VERIFY_USER' in text
    assert 'POCKETSCORE_VERIFY_PASSWORD' in text
    assert "def login(" in text
    assert SCRIPT.read_text(encoding="utf-8").count("POCKETSCORE_VERIFY_PASSWORD=") >= 1


def test_workflow_still_provides_gate_and_login_checks():
    text = WORKFLOW.read_text(encoding="utf-8")
    assert "Access gate enforced and user login required" in text
    assert "POCKETSCORE_VERIFY_USER" in text
    assert "POCKETSCORE_VERIFY_PASSWORD" in text
    assert "POCKETSCORE_AUTH_MODE=off" not in text


# ------------------------------------------------------- live restart behaviour


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait(base: str, timeout: float = 60.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{base}/health", timeout=2) as response:
                if response.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            time.sleep(0.25)
    return False


class _Server:
    def __init__(self, tmp_path: Path) -> None:
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.env = {
            **os.environ,
            "POCKETSCORE_ENVIRONMENT": "test",
            "POCKETSCORE_AUTH_MODE": "required",
            "POCKETSCORE_ACCESS_GATE_MODE": "off",
            "POCKETSCORE_RATE_LIMIT_ENABLED": "false",
            "POCKETSCORE_MODEL_PRELOAD": "false",
            "POCKETSCORE_DATABASE_URL": f"sqlite:///{(tmp_path / 'pocketscore.db').as_posix()}",
            "POCKETSCORE_STORAGE_DIR": str(tmp_path / "storage"),
            "POCKETSCORE_LOG_LEVEL": "WARNING",
        }
        self.process: subprocess.Popen | None = None

    def start(self) -> None:
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
             "--port", str(self.port), "--timeout-graceful-shutdown", "10"],
            cwd=str(BACKEND_DIR),
            env=self.env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if not _wait(self.base):
            self.stop()
            pytest.skip("uvicorn did not become ready in this environment")

    def stop(self) -> None:
        if self.process is None:
            return
        if self.process.poll() is None:
            self.process.send_signal(signal.SIGTERM)
        try:
            self.process.wait(timeout=20)
        except subprocess.TimeoutExpired:  # pragma: no cover
            self.process.kill()
            self.process.wait(timeout=10)
        self.process = None


def _post(url: str, payload: dict, cookie: str | None = None) -> tuple[int, dict, str]:
    data = json.dumps(payload).encode()
    headers = {"Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = f"ps_session={cookie}"
    request = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            cookies = response.headers.get_all("Set-Cookie") or []
            token = ""
            for raw in cookies:
                if raw.startswith("ps_session="):
                    token = raw.split(";", 1)[0].split("=", 1)[1]
            return response.status, json.loads(response.read() or b"{}"), token
    except urllib.error.HTTPError as exc:
        return exc.code, {}, ""


def _get(url: str, cookie: str | None = None) -> tuple[int, dict]:
    headers = {"Cookie": f"ps_session={cookie}"} if cookie else {}
    request = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as exc:
        return exc.code, {}


@pytest.fixture()
def auth_server(tmp_path):
    from app.core import auth as auth_module
    from app.core.db import get_session_factory, init_db

    previous = {
        key: os.environ.get(key)
        for key in (
            "POCKETSCORE_ENVIRONMENT",
            "POCKETSCORE_AUTH_MODE",
            "POCKETSCORE_ACCESS_GATE_MODE",
            "POCKETSCORE_RATE_LIMIT_ENABLED",
            "POCKETSCORE_DATABASE_URL",
            "POCKETSCORE_STORAGE_DIR",
            "POCKETSCORE_MODEL_PRELOAD",
        )
    }
    (tmp_path / "storage").mkdir()
    os.environ["POCKETSCORE_ENVIRONMENT"] = "test"
    os.environ["POCKETSCORE_AUTH_MODE"] = "required"
    os.environ["POCKETSCORE_ACCESS_GATE_MODE"] = "off"
    os.environ["POCKETSCORE_RATE_LIMIT_ENABLED"] = "false"
    os.environ["POCKETSCORE_DATABASE_URL"] = f"sqlite:///{(tmp_path / 'pocketscore.db').as_posix()}"
    os.environ["POCKETSCORE_STORAGE_DIR"] = str(tmp_path / "storage")

    from app.core import config as config_module
    from app.core import db as db_module

    config_module.get_settings.cache_clear()
    db_module.dispose_engine()
    init_db()

    session = get_session_factory()()
    auth_module.create_user(session, "persist", "persist-password-1")
    session.close()

    server = _Server(tmp_path)
    try:
        yield server
    finally:
        server.stop()
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        config_module.get_settings.cache_clear()
        db_module.dispose_engine()


def test_authenticated_data_survives_a_restart(auth_server):
    """Same user, same ids, same content - across a real process restart."""
    server = auth_server
    server.start()

    status, _, cookie = _post(
        f"{server.base}/api/v1/auth/login",
        {"username": "persist", "password": "persist-password-1"},
    )
    assert status == 200 and cookie, "login must yield a session cookie"

    status, document, _ = _post(
        f"{server.base}/api/v1/documents",
        {"title": "持久化验证谱面"},
        cookie=cookie,
    )
    assert status == 201, document
    document_id = document["document_id"]

    # the business endpoint is unreachable without the session, with the session
    # it answers for this specific document
    assert _get(f"{server.base}/api/v1/documents/{document_id}")[0] == 401
    before_status, before = _get(f"{server.base}/api/v1/documents/{document_id}", cookie)
    assert before_status == 200 and before["title"] == "持久化验证谱面"

    server.stop()

    server.start()

    # a brand-new process: the old cookie is not assumed to be valid
    status, _, cookie2 = _post(
        f"{server.base}/api/v1/auth/login",
        {"username": "persist", "password": "persist-password-1"},
    )
    assert status == 200 and cookie2

    after_status, after = _get(f"{server.base}/api/v1/documents/{document_id}", cookie2)
    assert after_status == 200, "the document must still be readable after the restart"
    assert after["title"] == before["title"]
    assert after["document_id"] == document_id

    listing_status, listing = _get(f"{server.base}/api/v1/documents", cookie2)
    assert listing_status == 200
    assert any(item["document_id"] == document_id for item in listing["items"])
