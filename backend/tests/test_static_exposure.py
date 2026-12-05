"""Static-route storage exposure tests (R.4.3 B3).

The ``/static`` mount must serve only derived artwork and never expose the
storage root. Uploaded audio, MIDI exports and other private files live under the
same root and must only be reachable through the authenticated ``/api/v1``
endpoints. These tests prove a client cannot read a private file by guessing its
on-disk relative path under ``/static``.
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
def secured(tmp_path, monkeypatch):
    """Isolated app whose storage root is probed over the raw `/static` prefix."""
    from app.core import config as config_module
    from app.core import db as db_module

    root = tmp_path / "app-data"
    storage = root / "storage"
    for sub in ("audio", "midi", "uploads", "artwork"):
        (storage / sub).mkdir(parents=True)

    monkeypatch.setenv("POCKETSCORE_ENVIRONMENT", "test")
    monkeypatch.setenv("POCKETSCORE_DATABASE_URL", f"sqlite:///{(root / 'pocketscore.db').as_posix()}")
    monkeypatch.setenv("POCKETSCORE_STORAGE_DIR", str(storage))
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_MODE", "off")
    monkeypatch.setenv("POCKETSCORE_MODEL_PRELOAD", "false")
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()

    from app.core.db import init_db

    init_db()

    from fastapi.testclient import TestClient

    # Build a fresh app via the factory so this fixture's storage is the one the
    # /static mount actually points at (the module-level `app` is a singleton and
    # would otherwise keep whichever storage it was first built against).
    from app.main import create_app

    client = TestClient(create_app())
    yield {"client": client, "storage": storage}
    client.close()
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()


def _upload(secured) -> dict:
    response = secured["client"].post(
        "/api/v1/audio/upload",
        files={"file": ("song.wav", _wav(), "audio/wav")},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_static_mount_serves_only_artwork(secured):
    artwork = secured["storage"] / "artwork" / "ab12cd.jpg"
    artwork.write_bytes(b"\xff\xd8\xff\xe0" + b"0" * 64)

    secret = secured["storage"] / "audio" / "ab" / "deadbeef.wav"
    secret.parent.mkdir(parents=True, exist_ok=True)
    secret.write_bytes(b"TOP-SECRET-AUDIO-BYTES")

    client = secured["client"]

    # derived artwork remains a display-facing static asset
    assert client.get("/static/artwork/ab12cd.jpg").status_code == 200

    # private files are unreachable under /static however the path is guessed
    for path in (
        "/static/audio/ab/deadbeef.wav",
        "/static/audio/deadbeef.wav",
        "/static/midi/anything.mid",
        "/static/uploads/anything.wav",
        "/static/deadbeef.wav",
        "/static/artwork/../audio/ab/deadbeef.wav",
    ):
        response = client.get(path)
        assert response.status_code != 200, path
        assert b"TOP-SECRET-AUDIO-BYTES" not in response.content, path


def test_uploaded_asset_not_served_via_static(secured):
    payload = _upload(secured)

    from app.core.db import get_session_factory
    from app.models.audio import AudioAssetRecord

    session = get_session_factory()()
    record = session.get(AudioAssetRecord, payload["asset_id"])
    relative = record.stored_path
    session.close()

    assert relative.startswith("audio/")
    response = secured["client"].get(f"/static/{relative}")
    assert response.status_code != 200
    assert b"RIFF" not in response.content
