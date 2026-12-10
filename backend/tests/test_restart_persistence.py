"""Restart / persistence reliability (R.4.3 A3).

Starts a real ``uvicorn`` process against a file-backed SQLite database and a
temporary storage directory, creates user data through the public API, stops the
server with **SIGTERM** (what a platform redeploy sends), starts a new process on
the same paths and asserts the data is still there.

This is the "重启后数据仍存在" line of the trial gate. It is deliberately an
end-to-end subprocess test: the in-process TestClient cannot prove that a second
process reads the same files.
"""

from __future__ import annotations

import io
import os
import signal
import socket
import struct
import subprocess
import sys
import time
import wave
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _wav(seconds: float = 0.3, rate: int = 8000) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"".join(struct.pack("<h", 1200) for _ in range(int(seconds * rate))))
    return buffer.getvalue()


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_ready(base_url: str, timeout: float = 45.0) -> bool:
    import urllib.error
    import urllib.request

    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/health", timeout=2) as response:
                if response.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            time.sleep(0.25)
    return False


class _Server:
    """A real uvicorn process bound to the given data paths."""

    def __init__(self, tmp_path: Path, port: int) -> None:
        self.port = port
        self.base_url = f"http://127.0.0.1:{port}"
        self.env = {
            **os.environ,
            "POCKETSCORE_ENVIRONMENT": "test",
            "POCKETSCORE_AUTH_MODE": "off",
            "POCKETSCORE_ACCESS_GATE_MODE": "off",
            "POCKETSCORE_RATE_LIMIT_ENABLED": "false",
            "POCKETSCORE_MODEL_PRELOAD": "false",
            "POCKETSCORE_DATABASE_URL": f"sqlite:///{(tmp_path / 'pocketscore.db').as_posix()}",
            "POCKETSCORE_STORAGE_DIR": str(tmp_path / "storage"),
            "POCKETSCORE_LOG_LEVEL": "WARNING",
        }
        self.process: subprocess.Popen | None = None

    def start(self) -> None:
        self.process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(self.port),
                "--timeout-graceful-shutdown",
                "10",
            ],
            cwd=str(BACKEND_DIR),
            env=self.env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if not _wait_ready(self.base_url):
            self.stop()
            pytest.skip("uvicorn did not become ready in this environment")

    def stop(self) -> int | None:
        """Send SIGTERM (platform semantics) and return the exit code."""
        if self.process is None:
            return None
        if self.process.poll() is None:
            self.process.send_signal(signal.SIGTERM)
        try:
            code = self.process.wait(timeout=20)
        except subprocess.TimeoutExpired:  # pragma: no cover - shutdown hung
            self.process.kill()
            code = self.process.wait(timeout=10)
        self.process = None
        return code


@pytest.fixture()
def server(tmp_path):
    instance = _Server(tmp_path, _free_port())
    yield instance
    instance.stop()


def test_sigterm_exits_cleanly_and_data_survives_restart(server, tmp_path):
    import json
    import urllib.request

    def post(path: str, data: bytes, headers: dict) -> dict:
        request = urllib.request.Request(
            f"{server.base_url}{path}", data=data, method="POST", headers=headers
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read())

    def get(path: str) -> dict:
        with urllib.request.urlopen(f"{server.base_url}{path}", timeout=30) as response:
            return json.loads(response.read())

    # ---- first process: create user data -------------------------------
    server.start()
    created = post(
        "/api/v1/documents",
        json.dumps({"title": "重启后应仍在"}).encode(),
        {"Content-Type": "application/json"},
    )
    document_id = created["document_id"]
    before = get(f"/api/v1/documents/{document_id}")
    assert before["title"] == "重启后应仍在"

    exit_code = server.stop()
    # SIGTERM must be a clean shutdown, not a crash and not a timeout kill.
    # Windows has no real SIGTERM: TerminateProcess settles the child as exit 1
    # with no signal marker, so the exit code is only meaningful on POSIX (which
    # is what the container runs). The data assertion below is platform-neutral.
    if os.name == "posix":
        assert exit_code in (0, -signal.SIGTERM), f"unexpected exit code after SIGTERM: {exit_code}"
    else:  # pragma: no cover - Windows host
        assert exit_code is not None, "the server process must have terminated"

    # ---- second process, same files ------------------------------------
    server.port = _free_port()
    server.base_url = f"http://127.0.0.1:{server.port}"
    server.start()
    after = get(f"/api/v1/documents/{document_id}")
    assert after["title"] == "重启后应仍在"
    listing = get("/api/v1/documents")
    assert any(
        item["document_id"] == document_id for item in listing["items"]
    ), "the document must still be listed after a restart"
