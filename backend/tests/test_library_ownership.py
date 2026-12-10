"""R.4.3.3-LIB.3.5.2: dual-user isolation of the Library API (T-01..T-15 style).

Every case is a real HTTP request against a hardened instance
(``AUTH_MODE=required``): two users with independent sessions, public platform
tracks, private imports and unclaimed legacy rows. The rules under test are the
frozen LIB.2 decisions - public catalogue visible to all, private rows visible
only to their owner, unclaimed rows visible to nobody, favourites/playlists/
history strictly per-user, cross-user access a uniform 404.
"""

from __future__ import annotations

import io
import struct
import wave

import pytest


def _wav(seconds: float = 0.4, rate: int = 22050) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"".join(struct.pack("<h", 900) for _ in range(int(seconds * rate))))
    return buffer.getvalue()


@pytest.fixture()
def ctx(tmp_path, monkeypatch):
    from app.core import auth as auth_module
    from app.core import config as config_module
    from app.core import db as db_module
    from app.core.db import get_session_factory, init_db

    root = tmp_path / "app-data"
    (root / "storage").mkdir(parents=True)
    monkeypatch.setenv("POCKETSCORE_ENVIRONMENT", "test")
    monkeypatch.setenv("POCKETSCORE_AUTH_MODE", "required")
    monkeypatch.setenv("POCKETSCORE_ACCESS_GATE_MODE", "off")
    monkeypatch.setenv("POCKETSCORE_DATABASE_URL", f"sqlite:///{(root / 'app.db').as_posix()}")
    monkeypatch.setenv("POCKETSCORE_STORAGE_DIR", str(root / "storage"))
    monkeypatch.setenv("POCKETSCORE_MODEL_PRELOAD", "false")
    monkeypatch.setenv("POCKETSCORE_RATE_LIMIT_ENABLED", "false")
    monkeypatch.setenv("POCKETSCORE_MAX_UPLOAD_MB", "1")
    config_module.get_settings.cache_clear()
    db_module.dispose_engine()
    init_db()
    # 0004/0005 semantics live in alembic, but init_db() (create_all) already
    # reflects the updated models; the dual-user behaviour is identical.

    from fastapi.testclient import TestClient

    from app.main import create_app

    session = get_session_factory()()
    alice = auth_module.create_user(session, "alice", "alice-password-1")
    bob = auth_module.create_user(session, "bob", "bob-password-1")
    alice_token = auth_module.start_session(session, alice)[0]
    bob_token = auth_module.start_session(session, bob)[0]

    # a public platform catalogue track (is_local=False)
    from app.models.source import MusicSourceRecord, UnifiedTrackRecord
    from app.services import library as library_service

    # "local" must exist first: the unclaimed legacy row references it, and
    # ensure_local_source() commits on its own.
    library_service.ensure_local_source(session)

    session.add(
        MusicSourceRecord(
            id="spotify", provider="spotify", display_name="Spotify", status="connected",
            config_json="{}", capabilities_json="{}",
        )
    )
    session.add(
        UnifiedTrackRecord(
            id="trk-public", source_id="spotify", external_track_id="sp-1",
            title="Public Song", artist="Various", album="Comp", duration=180.0,
            availability="metadata_only", metadata_json="{}", is_local=False,
        )
    )
    # an unclaimed legacy local track: is_local but owner_id IS NULL
    session.add(
        UnifiedTrackRecord(
            id="trk-unclaimed", source_id="local", external_track_id="asset:legacy",
            title="Legacy Import", artist="?", album="本地导入", duration=120.0,
            availability="streamable", metadata_json="{}", is_local=True,
        )
    )
    session.commit()
    session.close()

    client = TestClient(create_app())
    yield {
        "client": client,
        "alice": {"Authorization": f"Bearer {alice_token}"},
        "bob": {"Authorization": f"Bearer {bob_token}"},
        "ids": {"alice": alice.id, "bob": bob.id},
        "factory": get_session_factory,
    }
    client.close()


def _import(ctx, who: str, title: str) -> dict:
    response = ctx["client"].post(
        "/api/v1/library/import",
        files={"file": (f"{title}.wav", _wav(), "audio/wav")},
        data={"title": title},
        headers=ctx[who],
    )
    assert response.status_code == 201, response.text
    return response.json()


def _track_ids(ctx, who: str) -> set[str]:
    listing = ctx["client"].get("/api/v1/library/tracks?limit=200", headers=ctx[who])
    assert listing.status_code == 200
    return {item["track_id"] for item in listing.json()["items"]}


# --------------------------------------------------------------- T-01..T-03


def test_track_visibility_isolation(ctx):
    track_a = _import(ctx, "alice", "Alice Import")
    track_b = _import(ctx, "bob", "Bob Import")

    ids_a, ids_b = _track_ids(ctx, "alice"), _track_ids(ctx, "bob")
    assert track_a["track_id"] in ids_a and track_a["track_id"] not in ids_b
    assert track_b["track_id"] in ids_b and track_b["track_id"] not in ids_a
    assert "trk-public" in ids_a and "trk-public" in ids_b  # public for everyone

    direct = ctx["client"].get(f"/api/v1/library/tracks/{track_b['track_id']}", headers=ctx["alice"])
    assert direct.status_code == 404


def test_unclaimed_local_tracks_invisible(ctx):
    for who in ("alice", "bob"):
        assert "trk-unclaimed" not in _track_ids(ctx, who)
        assert ctx["client"].get("/api/v1/library/tracks/trk-unclaimed", headers=ctx[who]).status_code == 404


def test_search_pagination_cannot_leak(ctx):
    track_a = _import(ctx, "alice", "Hidden From Bob")
    hits = ctx["client"].get("/api/v1/library/tracks?query=Hidden&limit=200", headers=ctx["bob"])
    assert track_a["track_id"] not in {i["track_id"] for i in hits.json()["items"]}


# ----------------------------------------------------------------- T-05/04


def test_favorites_are_per_user(ctx):
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]
    assert client.post("/api/v1/library/favorites/trk-public", headers=a).status_code == 204
    assert client.post("/api/v1/library/favorites/trk-public", headers=a).status_code == 204  # idempotent

    fav_a = client.get("/api/v1/library/favorites", headers=a).json()
    fav_b = client.get("/api/v1/library/favorites", headers=b).json()
    assert any(item["track_id"] == "trk-public" for item in fav_a["items"])
    assert fav_b["total"] == 0

    # bob removing alice's favourite changes nothing for alice
    assert client.delete("/api/v1/library/favorites/trk-public", headers=b).status_code == 204
    assert client.get("/api/v1/library/favorites", headers=a).json()["total"] == 1


def test_cannot_favorite_invisible_tracks(ctx):
    track_a = _import(ctx, "alice", "Alice Only")
    assert ctx["client"].post(
        f"/api/v1/library/favorites/{track_a['track_id']}", headers=ctx["bob"]
    ).status_code == 404
    assert ctx["client"].post(
        "/api/v1/library/favorites/trk-unclaimed", headers=ctx["alice"]
    ).status_code == 404


# ----------------------------------------------------------------- T-07..10


def test_playlists_isolated_and_unclaimed(ctx):
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]
    created = client.post("/api/v1/library/playlists", json={"name": "Alice Mix"}, headers=a)
    assert created.status_code == 201, created.text
    playlist_id = created.json()["playlist_id"]

    listing_b = client.get("/api/v1/library/playlists", headers=b).json()
    assert all(p["playlist_id"] != playlist_id for p in listing_b["items"])
    assert client.get(f"/api/v1/library/playlists/{playlist_id}/tracks", headers=b).status_code == 404
    assert client.delete(f"/api/v1/library/playlists/{playlist_id}", headers=b).status_code == 404

    # alice can add a public track; bob cannot, and nobody can add invisible ones
    assert client.post(
        f"/api/v1/library/playlists/{playlist_id}/tracks/trk-public", headers=a
    ).status_code == 204
    assert client.post(
        f"/api/v1/library/playlists/{playlist_id}/tracks/trk-public", headers=b
    ).status_code == 404

    track_b = _import(ctx, "bob", "Bob Only")
    assert client.post(
        f"/api/v1/library/playlists/{playlist_id}/tracks/{track_b['track_id']}", headers=a
    ).status_code == 404
    assert client.post(
        f"/api/v1/library/playlists/{playlist_id}/tracks/trk-unclaimed", headers=a
    ).status_code == 404


def test_public_playlists_are_read_only(ctx):
    from app.models.source import UnifiedPlaylistRecord

    session = ctx["factory"]()()
    session.add(
        UnifiedPlaylistRecord(
            id="pl-public", source_id="spotify", external_playlist_id="sp-pl",
            name="Editorial", is_user_owned=False, owner_id=None,
        )
    )
    session.commit()
    session.close()

    client = ctx["client"]
    for who in ("alice", "bob"):
        ids = {p["playlist_id"] for p in client.get("/api/v1/library/playlists", headers=ctx[who]).json()["items"]}
        assert "pl-public" in ids  # readable by everyone
        assert client.post("/api/v1/library/playlists/pl-public/tracks/trk-public", headers=ctx[who]).status_code == 404
        assert client.delete("/api/v1/library/playlists/pl-public", headers=ctx[who]).status_code == 404


# ----------------------------------------------------------------- T-11/12


def test_history_isolated_and_clear_scoped(ctx):
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]
    from app.models.source import PlaybackHistoryRecord

    session = ctx["factory"]()()
    # unclaimed legacy history: must never appear and must survive any clear
    session.add(
        PlaybackHistoryRecord(
            track_id="trk-public", position_seconds=0.0, completed=True, owner_id=None
        )
    )
    session.commit()
    session.close()

    assert client.post("/api/v1/library/history", json={"track_id": "trk-public"}, headers=a).status_code == 201
    assert client.post("/api/v1/library/history", json={"track_id": "trk-public"}, headers=a).status_code == 201
    assert client.post("/api/v1/library/history", json={"track_id": "trk-public"}, headers=b).status_code == 201

    hist_a = client.get("/api/v1/library/history", headers=a).json()
    hist_b = client.get("/api/v1/library/history", headers=b).json()
    assert len(hist_a["items"]) == 2 and len(hist_b["items"]) == 1
    # the NULL-owner row is invisible to both
    assert all(h["track"]["track_id"] == "trk-public" for h in hist_b["items"])
    # 4 DB rows exist (2 alice + 1 bob + 1 unclaimed); exactly the unclaimed one
    # is hidden from both users
    assert len(hist_a["items"]) + len(hist_b["items"]) == 3
    session = ctx["factory"]()()
    total_rows = session.query(PlaybackHistoryRecord).count()
    session.close()
    assert total_rows == 4

    cleared = client.delete("/api/v1/library/history", headers=b).json()
    assert cleared["removed"] == 1
    assert len(client.get("/api/v1/library/history", headers=a).json()["items"]) == 2

    session = ctx["factory"]()()
    leftover = session.query(PlaybackHistoryRecord).filter(PlaybackHistoryRecord.owner_id.is_(None)).count()
    session.close()
    assert leftover == 1  # unclaimed survives every user's clear


def test_history_write_requires_visible_track(ctx):
    track_a = _import(ctx, "alice", "Alice Track")
    assert ctx["client"].post(
        "/api/v1/library/history", json={"track_id": track_a["track_id"]}, headers=ctx["bob"]
    ).status_code == 404
    assert ctx["client"].post(
        "/api/v1/library/history", json={"track_id": "trk-unclaimed"}, headers=ctx["alice"]
    ).status_code == 404


# ----------------------------------------------------------------- T-04/13


def test_import_links_asset_and_track_to_same_owner(ctx):
    imported = _import(ctx, "alice", "Consistent Owner")
    asset_id = imported["metadata"]["audio_asset_id"]
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]

    assert client.get(f"/api/v1/audio/assets/{asset_id}", headers=a).status_code == 200
    assert client.get(f"/api/v1/audio/assets/{asset_id}", headers=b).status_code == 404
    assert client.get(f"/api/v1/audio/assets/{asset_id}/stream", headers=a).status_code == 200
    assert client.get(f"/api/v1/audio/assets/{asset_id}/stream", headers=b).status_code == 404
    assert client.delete(f"/api/v1/audio/assets/{asset_id}", headers=b).status_code == 404

    session = ctx["factory"]()()
    from app.models.audio import AudioAssetRecord
    from app.models.source import UnifiedTrackRecord

    asset = session.get(AudioAssetRecord, asset_id)
    track = session.get(UnifiedTrackRecord, imported["track_id"])
    assert asset.owner_id == track.owner_id == ctx["ids"]["alice"]
    session.close()


def test_import_rejects_oversized_body(ctx):
    # cap is 1MB in this fixture; a 1.2MB body must be refused with 413 and must
    # leave no half-registered asset or track behind.
    big = _wav() + b"\0" * (1200 * 1024)
    before = _track_ids(ctx, "alice")
    response = ctx["client"].post(
        "/api/v1/library/import",
        files={"file": ("big.wav", big, "audio/wav")},
        headers=ctx["alice"],
    )
    assert response.status_code == 413, response.text
    assert response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
    assert _track_ids(ctx, "alice") == before


def test_aggregations_do_not_leak(ctx):
    _import(ctx, "alice", "Agg Leak Candidate")
    client = ctx["client"]
    stats_b = client.get("/api/v1/library/stats", headers=ctx["bob"]).json()
    tracks_b = client.get("/api/v1/library/tracks?limit=200", headers=ctx["bob"]).json()["total"]
    assert stats_b["tracks"] == tracks_b  # same predicate, no leak, no drift

    albums = client.get("/api/v1/library/albums", headers=ctx["bob"]).json()
    titles = " ".join(a["album"] for a in albums["items"])
    assert "本地导入" not in titles or all(
        a["track_count"] == 0 for a in albums["items"] if a["album"] == "本地导入"
    )


def test_track_detail_carries_visibility(ctx):
    imported = _import(ctx, "alice", "Detail Check")
    tid = imported["track_id"]
    assert ctx["client"].get(f"/api/v1/library/tracks/{tid}", headers=ctx["alice"]).status_code == 200
    assert ctx["client"].get(f"/api/v1/library/tracks/{tid}", headers=ctx["bob"]).status_code == 404


# ------------------------------------------- cross-module owner passthrough


def test_playback_resolves_own_private_track_only(ctx):
    """LIB.3.5.4: /playback/stream must scope the track to the caller."""
    imported = _import(ctx, "alice", "Play Me")
    tid = imported["track_id"]
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]

    own = client.get(f"/api/v1/playback/stream/{tid}", headers=a)
    assert own.status_code == 200, own.text
    assert own.json()["track_id"] == tid

    assert client.get(f"/api/v1/playback/stream/{tid}", headers=b).status_code == 404
    assert client.get("/api/v1/playback/stream/trk-unclaimed", headers=a).status_code == 404


def test_transcription_accepts_own_track_only(ctx):
    """LIB.3.5.4: create_job(track_id=...) resolves the track with the caller."""
    imported = _import(ctx, "alice", "Transcribe Me")
    tid = imported["track_id"]
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]

    own = client.post("/api/v1/transcription/jobs", json={"track_id": tid, "user_confirmed_rights": True}, headers=a)
    # eligibility may legitimately refuse (permissions), but it must NOT be a 404
    assert own.status_code != 404, own.text
    assert own.status_code in (201, 403, 409), own.text

    other = client.post("/api/v1/transcription/jobs", json={"track_id": tid, "user_confirmed_rights": True}, headers=b)
    assert other.status_code == 404, other.text


def test_eligibility_is_owner_scoped(ctx):
    """LIB.3.5.4: eligibility endpoints must not expose another user's track."""
    imported = _import(ctx, "alice", "Eligible?")
    tid = imported["track_id"]
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]

    assert client.get(f"/api/v1/eligibility/{tid}", headers=a).status_code == 200
    assert client.get(f"/api/v1/eligibility/{tid}", headers=b).status_code == 404
    assert client.get("/api/v1/eligibility/trk-unclaimed", headers=a).status_code == 404


# --------------------------------------------- LIB.3.6 H-01 / H-02 regressions


def test_created_source_is_owned_and_readable(ctx):
    """H-01: a source created through the API must belong to its creator."""
    from app.services.sources.registry import USER_CREATABLE

    provider = sorted(USER_CREATABLE)[0]
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]

    created = client.post(
        "/api/v1/sources",
        json={"provider": provider, "display_name": "Alice Server One"},
        headers=a,
    )
    assert created.status_code == 201, created.text
    source_id = created.json()["source_id"]

    own = client.get(f"/api/v1/sources/{source_id}", headers=a)
    assert own.status_code == 200, "the creator must be able to read their own source"

    assert client.get(f"/api/v1/sources/{source_id}", headers=b).status_code == 404
    assert client.delete(f"/api/v1/sources/{source_id}", headers=b).status_code == 404

    ids_a = {s["source_id"] for s in client.get("/api/v1/sources", headers=a).json()}
    ids_b = {s["source_id"] for s in client.get("/api/v1/sources", headers=b).json()}
    assert source_id in ids_a and source_id not in ids_b

    session = ctx["factory"]()()
    from app.models.source import MusicSourceRecord

    assert session.get(MusicSourceRecord, source_id).owner_id == ctx["ids"]["alice"]
    session.close()


def test_stats_counts_shared_and_own_sources(ctx):
    """H-02: the shared local source counts for everyone, private ones only for
    their owner - and one user's sources never inflate another's number."""
    from app.services.sources.registry import USER_CREATABLE

    provider = sorted(USER_CREATABLE)[0]
    client, a, b = ctx["client"], ctx["alice"], ctx["bob"]

    before_a = client.get("/api/v1/library/stats", headers=a).json()["sources"]
    before_b = client.get("/api/v1/library/stats", headers=b).json()["sources"]

    for index in range(2):
        assert client.post(
            "/api/v1/sources",
            json={"provider": provider, "display_name": f"Alice Two {index}"},
            headers=a,
        ).status_code == 201

    after_a = client.get("/api/v1/library/stats", headers=a).json()["sources"]
    after_b = client.get("/api/v1/library/stats", headers=b).json()["sources"]

    assert after_a == before_a + 2, "the creator sees their new sources"
    assert after_b == before_b, "another user's sources must not be counted"
    assert after_b >= 1, "the shared local source is part of every user's count"

# ---------------------------------------- LIB.3.7 additional coverage (E1/E2)


def _create_source(ctx, who: str, name: str):
    from app.services.sources.registry import USER_CREATABLE

    provider = sorted(USER_CREATABLE)[0]
    return ctx["client"].post(
        "/api/v1/sources",
        json={"provider": provider, "display_name": name},
        headers=ctx[who],
    )


def test_owner_can_delete_own_source(ctx):
    """E1 Test 6: the owner deletes their own source and it disappears."""
    client, a = ctx["client"], ctx["alice"]
    created = _create_source(ctx, "alice", "Delete Me")
    assert created.status_code == 201, created.text
    source_id = created.json()["source_id"]

    assert client.delete(f"/api/v1/sources/{source_id}", headers=a).status_code == 204
    assert client.get(f"/api/v1/sources/{source_id}", headers=a).status_code == 404


def test_local_source_stays_shared_and_unclaimed(ctx):
    """E1 Test 7: the built-in local source is shared and never user-owned."""
    from app.models.source import MusicSourceRecord
    from app.services import library as library_service

    session = ctx["factory"]()()
    library_service.ensure_local_source(session)
    local = session.get(MusicSourceRecord, library_service.LOCAL_SOURCE_ID)
    assert local is not None
    assert local.owner_id is None, "the shared local source must not get a user owner"
    session.close()

    # addressable by both users even though it belongs to nobody
    for who in ("alice", "bob"):
        assert ctx["client"].get(
            f"/api/v1/sources/{library_service.LOCAL_SOURCE_ID}", headers=ctx[who]
        ).status_code == 200


def test_unclaimed_foreign_source_is_not_counted(ctx):
    """E2 Test 11: a non-local source with owner_id NULL is unclaimed history.

    It must not be visible to anybody and must not inflate stats.
    """
    from app.models.source import MusicSourceRecord

    session = ctx["factory"]()()
    session.add(
        MusicSourceRecord(
            id="src_orphan", provider="subsonic", display_name="Orphan",
            status="connected", config_json="{}", capabilities_json="{}", owner_id=None,
        )
    )
    session.commit()
    session.close()

    client = ctx["client"]
    for who in ("alice", "bob"):
        ids = {s["source_id"] for s in client.get("/api/v1/sources", headers=ctx[who]).json()}
        assert "src_orphan" not in ids
        assert client.get("/api/v1/sources/src_orphan", headers=ctx[who]).status_code == 404

    # and it does not appear in the count: only the shared LOCAL_SOURCE may be NULL
    stats = client.get("/api/v1/library/stats", headers=ctx["alice"]).json()
    assert stats["sources"] == client.get("/api/v1/library/stats", headers=ctx["bob"]).json()["sources"]
