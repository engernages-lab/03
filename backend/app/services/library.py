"""Unified music library: sources, tracks, favourites, playlists, history.

Merging rule: tracks are **never** merged by title alone.  A canonical group is
only formed when two providers report the same ISRC (or, failing that, the same
normalised artist + title + a duration within 2 seconds) — and grouping is
metadata-only, never a shared audio or playback permission.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError
from app.core.logging import get_logger
from app.models.audio import AudioAssetRecord
from app.models.source import (
    FavoriteRecord,
    MusicSourcePermissionRecord,
    MusicSourceRecord,
    PlaybackHistoryRecord,
    PlaylistTrackRecord,
    TranscriptionJobRecord,
    UnifiedPlaylistRecord,
    UnifiedTrackRecord,
)
from app.schemas.music_document import new_id
from app.services import ownership
from app.services.audio import assets as audio_assets
from app.services.sources.base import TrackDTO

logger = get_logger("pocketscore.library")

LOCAL_SOURCE_ID = "local"

#: ``owner_id`` stand-in for a single-user deployment (authentication disabled).
#: ``user_favorites.owner_id`` is NOT NULL, so the dev/test instance still needs
#: a concrete value. This reserved literal can never collide with a real user id
#: (those are ``usr_`` + 12 hex chars) and is never returned to a client.
ANONYMOUS_OWNER_ID = "anonymous"

DEFAULT_PERMISSIONS = {
    "local": {
        "metadata_access": True, "playback_access": True, "audio_read_access": True,
        "ai_processing_permission": False, "model_training_permission": False,
    },
    "subsonic": {
        "metadata_access": True, "playback_access": True, "audio_read_access": True,
        "ai_processing_permission": False, "model_training_permission": False,
    },
    "apple_music": {
        "metadata_access": True, "playback_access": True, "audio_read_access": False,
        "ai_processing_permission": False, "model_training_permission": False,
    },
    "spotify": {
        "metadata_access": True, "playback_access": True, "audio_read_access": False,
        "ai_processing_permission": False, "model_training_permission": False,
    },
    "netease": {
        "metadata_access": False, "playback_access": False, "audio_read_access": False,
        "ai_processing_permission": False, "model_training_permission": False,
    },
    "qqmusic": {
        "metadata_access": False, "playback_access": False, "audio_read_access": False,
        "ai_processing_permission": False, "model_training_permission": False,
    },
}


# ---------------------------------------------------------------------------
# sources
# ---------------------------------------------------------------------------

def ensure_local_source(session: Session) -> MusicSourceRecord:
    """Return the built-in local source, creating it on first use.

    Two concurrent requests can both see "missing" and race to insert, so the
    insert is guarded: on an integrity error the winner's row is re-read instead
    of surfacing a 500 to the loser.
    """
    record = session.get(MusicSourceRecord, LOCAL_SOURCE_ID)
    if record is not None:
        return record

    record = MusicSourceRecord(
        id=LOCAL_SOURCE_ID,
        provider="local",
        display_name="本地音乐",
        status="connected",
        config_json="{}",
        capabilities_json=json.dumps(
            {
                "metadata": True, "playback": True, "audio_read": True,
                "ai_processing": False, "model_training": False,
                "playlists": True, "search": True, "favorites": True,
                "requires_auth": False,
            }
        ),
    )
    session.add(record)
    try:
        session.flush()
        session.add(
            MusicSourcePermissionRecord(
                id=new_id(), source_id=record.id, **DEFAULT_PERMISSIONS["local"]
            )
        )
        session.commit()
        return record
    except IntegrityError:
        session.rollback()
        existing = session.get(MusicSourceRecord, LOCAL_SOURCE_ID)
        if existing is None:  # pragma: no cover - only on an unexpected conflict
            raise
        return existing


def list_sources(
    session: Session, *, owner_id: Optional[str] = None
) -> List[MusicSourceRecord]:
    ensure_local_source(session)
    stmt = select(MusicSourceRecord).order_by(MusicSourceRecord.created_at)
    stmt = ownership.filter_query(stmt, MusicSourceRecord, owner_id)
    return list(session.execute(stmt).scalars())


def get_source(
    session: Session, source_id: str, *, owner_id: Optional[str] = None
) -> MusicSourceRecord:
    record = session.get(MusicSourceRecord, source_id)
    if record is None:
        raise NotFoundError(f"music source {source_id!r} not found", code="SOURCE_NOT_FOUND")
    # The built-in local source is shared infrastructure, never user-owned.
    if source_id != LOCAL_SOURCE_ID:
        ownership.assert_owned(
            record,
            owner_id,
            code="SOURCE_NOT_FOUND",
            message=f"music source {source_id!r} not found",
        )
    return record
    return record


def create_source(
    session: Session,
    *,
    provider: str,
    display_name: str,
    config: Dict[str, Any],
    status: str = "disconnected",
    owner_id: Optional[str] = None,
) -> MusicSourceRecord:
    """Create a user-owned source.

    ``owner_id`` comes from the authenticated request context, never from the
    body: ``get_source``/``list_sources`` refuse a non-local source without a
    matching owner, so a source stored with ``owner_id = NULL`` would be
    invisible to the very user who created it (LIB.3.6 H-01).
    """
    source_id = new_id("src_")
    record = MusicSourceRecord(
        id=source_id,
        provider=provider,
        display_name=display_name,
        status=status,
        config_json=json.dumps(config, ensure_ascii=False),
        capabilities_json="{}",
    )
    ownership.apply_owner(record, owner_id)
    session.add(record)
    session.flush()
    session.add(
        MusicSourcePermissionRecord(
            id=new_id(), source_id=source_id, **DEFAULT_PERMISSIONS.get(provider, DEFAULT_PERMISSIONS["local"])
        )
    )
    session.commit()
    return record


def delete_source(
    session: Session, source_id: str, *, owner_id: Optional[str] = None
) -> None:
    record = get_source(session, source_id, owner_id=owner_id)
    session.delete(record)
    session.commit()


def get_permissions(session: Session, source_id: str) -> MusicSourcePermissionRecord:
    record = session.execute(
        select(MusicSourcePermissionRecord).where(MusicSourcePermissionRecord.source_id == source_id)
    ).scalars().first()
    if record is None:
        record = MusicSourcePermissionRecord(
            id=new_id(), source_id=source_id,
            **DEFAULT_PERMISSIONS.get("local"),
        )
        session.add(record)
        session.commit()
    return record


def update_permissions(session: Session, source_id: str, **values: bool) -> MusicSourcePermissionRecord:
    record = get_permissions(session, source_id)
    for field, value in values.items():
        if value is not None and hasattr(record, field):
            setattr(record, field, bool(value))
    session.commit()
    return record


# ---------------------------------------------------------------------------
# tracks
# ---------------------------------------------------------------------------

def track_pk(source_id: str, external_id: str) -> str:
    """Stable internal track id derived from source + external id."""
    return hashlib.sha1(f"{source_id}:{external_id}".encode()).hexdigest()[:24]


def _normalise(text: str) -> str:
    return re.sub(r"[\s\-_·'\"!?.，,（）()]+", "", (text or "").lower())


def canonical_group_id(dto: TrackDTO) -> Optional[str]:
    """Metadata-only grouping key.

    **ISRC only.**  Title/artist/duration are deliberately not used: the spec
    forbids merging tracks by name, and two providers reporting the same title
    must never be treated as the same audio.
    """
    isrc = (dto.metadata or {}).get("isrc")
    if isrc:
        return f"isrc:{str(isrc).upper()}"
    return None


def upsert_tracks(
    session: Session,
    source_id: str,
    dtos: List[TrackDTO],
    *,
    owner_id: Optional[str] = None,
) -> Tuple[int, int]:
    """Insert/update catalogue rows.

    ``owner_id`` is only applied to *new* ``is_local`` rows: a public catalogue
    track stays ownerless (visible to everybody), and an existing row is never
    re-owned - that would auto-claim data nobody assigned.
    """
    created = 0
    updated = 0
    for dto in dtos:
        if not dto.external_id:
            continue
        pk = track_pk(source_id, dto.external_id)
        record = session.get(UnifiedTrackRecord, pk)
        if record is None:
            record = UnifiedTrackRecord(
                id=pk,
                source_id=source_id,
                external_track_id=dto.external_id,
                title=dto.title or "(未命名)",
                artist=dto.artist or "",
                album=dto.album or "",
                duration=dto.duration,
                artwork=dto.artwork,
                source_url=dto.source_url,
                availability=dto.availability,
                metadata_json=json.dumps(dto.metadata, ensure_ascii=False),
                canonical_group_id=dto.canonical_group_id or canonical_group_id(dto),
                audio_asset_id=dto.audio_asset_id,
                stream_url=dto.stream_url,
                is_local=dto.is_local,
            )
            if dto.is_local:
                ownership.apply_owner(record, owner_id)
            session.add(record)
            created += 1
        else:
            record.title = dto.title or record.title
            record.artist = dto.artist or record.artist
            record.album = dto.album or record.album
            record.duration = dto.duration or record.duration
            record.artwork = dto.artwork or record.artwork
            record.source_url = dto.source_url or record.source_url
            record.availability = dto.availability or record.availability
            record.metadata_json = json.dumps(dto.metadata, ensure_ascii=False)
            record.canonical_group_id = dto.canonical_group_id or record.canonical_group_id
            record.audio_asset_id = dto.audio_asset_id or record.audio_asset_id
            record.stream_url = dto.stream_url or record.stream_url
            updated += 1
    session.commit()
    return created, updated


def register_local_asset(
    session: Session,
    asset: AudioAssetRecord,
    *,
    owner_id: Optional[str] = None,
) -> UnifiedTrackRecord:
    """Expose an uploaded audio asset as a playable local track.

    The asset is re-read through the audio service with the caller's identity
    instead of trusting the passed object (or ``metadata_json.audio_asset_id``,
    which is never an authorization input): importing somebody else's upload
    looks exactly like a missing asset.
    """
    ensure_local_source(session)
    owned = audio_assets.get_asset(session, asset.id, owner_id=owner_id)
    dto = TrackDTO(
        external_id=f"asset:{owned.id}",
        title=owned.title or owned.filename,
        artist=owned.artist or "未知艺人",
        album="本地导入",
        duration=owned.duration,
        artwork=owned.artwork_path,
        availability="streamable",
        metadata={"audio_asset_id": owned.id, "checksum": owned.checksum_sha256},
        is_local=True,
        audio_asset_id=owned.id,
        stream_url=f"/api/v1/audio/assets/{owned.id}/stream",
    )
    upsert_tracks(session, LOCAL_SOURCE_ID, [dto], owner_id=owner_id)
    pk = track_pk(LOCAL_SOURCE_ID, dto.external_id)
    record = session.get(UnifiedTrackRecord, pk)
    assert record is not None
    return record


def get_track(
    session: Session, track_id: str, *, owner_id: Optional[str] = None
) -> UnifiedTrackRecord:
    """Fetch a track the caller may see; invisible and missing are the same 404.

    Visibility is applied as a query predicate rather than a ``session.get`` so
    the rule lives in exactly one place (``ownership.track_visible_clause``).
    """
    stmt = select(UnifiedTrackRecord).where(UnifiedTrackRecord.id == track_id)
    clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
    if clause is not None:
        stmt = stmt.where(clause)
    record = session.execute(stmt).scalars().first()
    if record is None:
        raise NotFoundError(f"track {track_id!r} not found", code="TRACK_NOT_FOUND")
    return record


def list_tracks(
    session: Session,
    *,
    query: Optional[str] = None,
    source_id: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    owner_id: Optional[str] = None,
) -> Tuple[List[UnifiedTrackRecord], int]:
    stmt = select(UnifiedTrackRecord)
    count_stmt = select(func.count()).select_from(UnifiedTrackRecord)
    conditions = []
    if query:
        like = f"%{query.strip()}%"
        conditions.append(
            UnifiedTrackRecord.title.ilike(like)
            | UnifiedTrackRecord.artist.ilike(like)
            | UnifiedTrackRecord.album.ilike(like)
        )
    if source_id:
        conditions.append(UnifiedTrackRecord.source_id == source_id)
    clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
    if clause is not None:
        conditions.append(clause)
    for condition in conditions:
        stmt = stmt.where(condition)
        count_stmt = count_stmt.where(condition)
    stmt = stmt.order_by(UnifiedTrackRecord.artist, UnifiedTrackRecord.title).limit(limit).offset(offset)
    rows = list(session.execute(stmt).scalars())
    total = int(session.execute(count_stmt).scalar_one())
    return rows, total


def track_to_dict(record: UnifiedTrackRecord) -> Dict[str, Any]:
    return {
        "track_id": record.id,
        "source_id": record.source_id,
        "external_track_id": record.external_track_id,
        "title": record.title,
        "artist": record.artist,
        "album": record.album,
        "duration": record.duration,
        "artwork": record.artwork,
        "source_url": record.source_url,
        "availability": record.availability,
        "metadata": json.loads(record.metadata_json or "{}"),
        "canonical_group_id": record.canonical_group_id,
        "stream_url": record.stream_url,
        "is_local": record.is_local,
        "play_count": record.play_count,
    }


# ---------------------------------------------------------------------------
# favourites
# ---------------------------------------------------------------------------

def _favorite_owner(owner_id: Optional[str]) -> str:
    """The ``owner_id`` value to store/query for favourites.

    Authenticated callers use their own id. A deployment with authentication off
    keeps the historical single-user behaviour by sharing one reserved key, so
    "add twice" is still idempotent and "remove" still only touches that one set.
    """
    if owner_id:
        return owner_id
    if ownership.enforce():
        # Unreachable through HTTP (``current_owner_id`` refuses first); kept so a
        # direct service call cannot write a favourite that belongs to nobody.
        ownership.require_owner_id(owner_id)
    return ANONYMOUS_OWNER_ID


def _find_favorite(session: Session, owner_id: Optional[str], track_id: str) -> Optional[FavoriteRecord]:
    return session.execute(
        select(FavoriteRecord).where(
            FavoriteRecord.owner_id == _favorite_owner(owner_id),
            FavoriteRecord.track_id == track_id,
        )
    ).scalars().first()


def add_favorite(
    session: Session, track_id: str, note: Optional[str] = None, *, owner_id: Optional[str] = None
) -> None:
    # The track must be visible to the caller first: that rejects another user's
    # private upload and any unclaimed local track, not just a missing id.
    get_track(session, track_id, owner_id=owner_id)
    if _find_favorite(session, owner_id, track_id) is None:
        session.add(
            FavoriteRecord(
                owner_id=_favorite_owner(owner_id), track_id=track_id, note=note
            )
        )
        session.commit()


def remove_favorite(session: Session, track_id: str, *, owner_id: Optional[str] = None) -> None:
    existing = _find_favorite(session, owner_id, track_id)
    if existing is not None:
        session.delete(existing)
        session.commit()


def list_favorites(
    session: Session, limit: int = 100, offset: int = 0, *, owner_id: Optional[str] = None
) -> Tuple[List[UnifiedTrackRecord], int]:
    stmt = (
        select(UnifiedTrackRecord)
        .join(FavoriteRecord, FavoriteRecord.track_id == UnifiedTrackRecord.id)
        .order_by(FavoriteRecord.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    count_stmt = select(func.count()).select_from(FavoriteRecord)
    track_clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
    if track_clause is not None:
        stmt = stmt.where(track_clause)
    if ownership.enforce():
        owner = _favorite_owner(owner_id)
        stmt = stmt.where(FavoriteRecord.owner_id == owner)
        count_stmt = count_stmt.where(FavoriteRecord.owner_id == owner)
    rows = list(session.execute(stmt).scalars())
    total = int(session.execute(count_stmt).scalar_one())
    return rows, total


def is_favorite(session: Session, track_id: str, *, owner_id: Optional[str] = None) -> bool:
    stmt = select(FavoriteRecord).where(FavoriteRecord.track_id == track_id)
    if ownership.enforce():
        stmt = stmt.where(FavoriteRecord.owner_id == _favorite_owner(owner_id))
    return session.execute(stmt).scalars().first() is not None


# ---------------------------------------------------------------------------
# playlists
# ---------------------------------------------------------------------------

def create_playlist(
    session: Session, name: str, description: str = "", *, owner_id: Optional[str] = None
) -> UnifiedPlaylistRecord:
    ensure_local_source(session)
    record = UnifiedPlaylistRecord(
        id=new_id("pl_"),
        source_id=LOCAL_SOURCE_ID,
        external_playlist_id=new_id("ext_"),
        name=name,
        description=description,
        is_user_owned=True,
    )
    ownership.apply_owner(record, owner_id)
    session.add(record)
    session.commit()
    return record


def list_playlists(
    session: Session, *, owner_id: Optional[str] = None
) -> List[UnifiedPlaylistRecord]:
    stmt = select(UnifiedPlaylistRecord).order_by(UnifiedPlaylistRecord.created_at)
    clause = ownership.playlist_visible_clause(UnifiedPlaylistRecord, owner_id)
    if clause is not None:
        stmt = stmt.where(clause)
    return list(session.execute(stmt).scalars())


def get_playlist(
    session: Session, playlist_id: str, *, owner_id: Optional[str] = None
) -> UnifiedPlaylistRecord:
    stmt = select(UnifiedPlaylistRecord).where(UnifiedPlaylistRecord.id == playlist_id)
    clause = ownership.playlist_visible_clause(UnifiedPlaylistRecord, owner_id)
    if clause is not None:
        stmt = stmt.where(clause)
    record = session.execute(stmt).scalars().first()
    if record is None:
        raise NotFoundError(f"playlist {playlist_id!r} not found", code="PLAYLIST_NOT_FOUND")
    return record


def playlist_tracks(
    session: Session, playlist_id: str, *, owner_id: Optional[str] = None
) -> List[UnifiedTrackRecord]:
    get_playlist(session, playlist_id, owner_id=owner_id)
    stmt = (
        select(UnifiedTrackRecord)
        .join(PlaylistTrackRecord, PlaylistTrackRecord.track_id == UnifiedTrackRecord.id)
        .where(PlaylistTrackRecord.playlist_id == playlist_id)
        .order_by(PlaylistTrackRecord.position)
    )
    # A readable playlist must not leak a track the viewer may not see.
    clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
    if clause is not None:
        stmt = stmt.where(clause)
    return list(session.execute(stmt).scalars())


def add_to_playlist(
    session: Session, playlist_id: str, track_id: str, *, owner_id: Optional[str] = None
) -> None:
    record = get_playlist(session, playlist_id, owner_id=owner_id)
    ownership.assert_playlist_mutable(record, owner_id)
    # Visibility first: a public playlist is read-only above, and a private
    # playlist may only reference tracks its owner can see.
    get_track(session, track_id, owner_id=owner_id)
    existing = session.execute(
        select(PlaylistTrackRecord).where(
            PlaylistTrackRecord.playlist_id == playlist_id,
            PlaylistTrackRecord.track_id == track_id,
        )
    ).scalars().first()
    if existing is not None:
        return
    count = int(
        session.execute(
            select(func.count()).select_from(PlaylistTrackRecord).where(
                PlaylistTrackRecord.playlist_id == playlist_id
            )
        ).scalar_one()
    )
    session.add(PlaylistTrackRecord(playlist_id=playlist_id, track_id=track_id, position=count))
    session.commit()


def remove_from_playlist(
    session: Session, playlist_id: str, track_id: str, *, owner_id: Optional[str] = None
) -> None:
    record = get_playlist(session, playlist_id, owner_id=owner_id)
    ownership.assert_playlist_mutable(record, owner_id)
    link = session.execute(
        select(PlaylistTrackRecord).where(
            PlaylistTrackRecord.playlist_id == playlist_id,
            PlaylistTrackRecord.track_id == track_id,
        )
    ).scalars().first()
    if link is not None:
        session.delete(link)
        session.commit()


def delete_playlist(
    session: Session, playlist_id: str, *, owner_id: Optional[str] = None
) -> None:
    record = get_playlist(session, playlist_id, owner_id=owner_id)
    ownership.assert_playlist_mutable(record, owner_id)
    session.delete(record)
    session.commit()


# ---------------------------------------------------------------------------
# history
# ---------------------------------------------------------------------------

def record_play(
    session: Session,
    track_id: str,
    position: float = 0.0,
    completed: bool = False,
    *,
    owner_id: Optional[str] = None,
) -> PlaybackHistoryRecord:
    record = get_track(session, track_id, owner_id=owner_id)
    entry = PlaybackHistoryRecord(track_id=track_id, position_seconds=position, completed=completed)
    ownership.apply_owner(entry, owner_id)
    session.add(entry)
    record.play_count = (record.play_count or 0) + 1
    session.commit()
    return entry


def list_history(
    session: Session, limit: int = 50, offset: int = 0, *, owner_id: Optional[str] = None
) -> List[Tuple[PlaybackHistoryRecord, UnifiedTrackRecord]]:
    stmt = (
        select(PlaybackHistoryRecord, UnifiedTrackRecord)
        .join(UnifiedTrackRecord, UnifiedTrackRecord.id == PlaybackHistoryRecord.track_id)
        .order_by(PlaybackHistoryRecord.played_at.desc())
        .limit(limit)
        .offset(offset)
    )
    if ownership.enforce():
        if not owner_id:
            # No identity means no history at all; ``owner_id IS NULL`` rows are
            # unclaimed leftovers and must never be shown to an anonymous caller.
            return []
        stmt = stmt.where(PlaybackHistoryRecord.owner_id == owner_id)
        track_clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
        if track_clause is not None:
            stmt = stmt.where(track_clause)
    return [(row[0], row[1]) for row in session.execute(stmt).all()]


def clear_history(session: Session, *, owner_id: Optional[str] = None) -> int:
    """Delete the caller's own history rows; NULL-owner rows are never touched."""
    stmt = select(PlaybackHistoryRecord)
    if ownership.enforce():
        if not owner_id:
            return 0
        stmt = stmt.where(PlaybackHistoryRecord.owner_id == owner_id)
    rows = list(session.execute(stmt).scalars())
    for row in rows:
        session.delete(row)
    session.commit()
    return len(rows)


# ---------------------------------------------------------------------------
# library statistics and aggregations
# ---------------------------------------------------------------------------

def library_stats(session: Session, *, owner_id: Optional[str] = None) -> Dict[str, Any]:
    """Counts the caller may see - built from the same clauses as the listings."""
    track_clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
    tracks_stmt = select(func.count()).select_from(UnifiedTrackRecord)
    duration_stmt = select(func.coalesce(func.sum(UnifiedTrackRecord.duration), 0.0))
    if track_clause is not None:
        tracks_stmt = tracks_stmt.where(track_clause)
        duration_stmt = duration_stmt.where(track_clause)

    sources_stmt = select(func.count()).select_from(MusicSourceRecord)
    if ownership.enforce():
        # The built-in local source is shared infrastructure (owner_id IS NULL)
        # and every user can use it, so it belongs in everybody's count; other
        # sources are private and only count for their owner. Counting with
        # just ``filter_query`` made this number 0 for every authenticated user
        # (LIB.3.6 H-02).
        sources_stmt = sources_stmt.where(
            or_(
                MusicSourceRecord.id == LOCAL_SOURCE_ID,
                MusicSourceRecord.owner_id == owner_id,
            )
        )

    playlists_stmt = select(func.count()).select_from(UnifiedPlaylistRecord)
    playlist_clause = ownership.playlist_visible_clause(UnifiedPlaylistRecord, owner_id)
    if playlist_clause is not None:
        playlists_stmt = playlists_stmt.where(playlist_clause)

    favorites_stmt = select(func.count()).select_from(FavoriteRecord)
    if ownership.enforce():
        favorites_stmt = favorites_stmt.where(
            FavoriteRecord.owner_id == _favorite_owner(owner_id)
        )

    jobs_stmt = select(func.count()).select_from(TranscriptionJobRecord)
    jobs_stmt = ownership.filter_query(jobs_stmt, TranscriptionJobRecord, owner_id)

    tracks = int(session.execute(tracks_stmt).scalar_one())
    total_duration = float(session.execute(duration_stmt).scalar_one())
    return {
        "tracks": tracks,
        "sources": int(session.execute(sources_stmt).scalar_one()),
        "playlists": int(session.execute(playlists_stmt).scalar_one()),
        "favorites": int(session.execute(favorites_stmt).scalar_one()),
        "transcription_jobs": int(session.execute(jobs_stmt).scalar_one()),
        "total_duration": round(total_duration, 2),
    }


def _visible_tracks(session: Session, owner_id: Optional[str]) -> List[UnifiedTrackRecord]:
    stmt = select(UnifiedTrackRecord)
    clause = ownership.track_visible_clause(UnifiedTrackRecord, owner_id)
    if clause is not None:
        stmt = stmt.where(clause)
    return list(session.execute(stmt).scalars())


def list_albums(
    session: Session, *, limit: int = 100, owner_id: Optional[str] = None
) -> Dict[str, Any]:
    """Album buckets derived from the rows this caller may see.

    Lives here (not in the API module) so the count can never disagree with
    :func:`list_tracks`: both apply the same visibility clause.
    """
    buckets: Dict[str, Dict[str, Any]] = {}
    for row in _visible_tracks(session, owner_id):
        key = f"{row.artist}||{row.album}"
        bucket = buckets.setdefault(
            key,
            {
                "album": row.album or "未知专辑",
                "artist": row.artist or "未知艺人",
                "artwork": row.artwork,
                "track_count": 0,
                "duration": 0.0,
                "source_ids": set(),
            },
        )
        bucket["track_count"] += 1
        bucket["duration"] += row.duration or 0.0
        bucket["source_ids"].add(row.source_id)
        bucket["artwork"] = bucket["artwork"] or row.artwork
    items = [
        {**value, "source_ids": sorted(value["source_ids"])}
        for value in buckets.values()
    ]
    items.sort(key=lambda item: (-item["track_count"], item["album"]))
    return {"items": items[:limit], "total": len(items)}


def list_artists(
    session: Session, *, limit: int = 100, owner_id: Optional[str] = None
) -> Dict[str, Any]:
    """Artist buckets derived from the rows this caller may see."""
    buckets: Dict[str, Dict[str, Any]] = {}
    for row in _visible_tracks(session, owner_id):
        name = row.artist or "未知艺人"
        bucket = buckets.setdefault(
            name, {"artist": name, "track_count": 0, "album_count": 0, "albums": set()}
        )
        bucket["track_count"] += 1
        if row.album:
            bucket["albums"].add(row.album)
    items = [
        {
            "artist": value["artist"],
            "track_count": value["track_count"],
            "album_count": len(value["albums"]),
        }
        for value in buckets.values()
    ]
    items.sort(key=lambda item: (-item["track_count"], item["artist"]))
    return {"items": items[:limit], "total": len(items)}


def sync_from_dtos(session: Session, source_id: str, dtos: List[TrackDTO]) -> Dict[str, int]:
    created, updated = upsert_tracks(session, source_id, dtos)
    return {"created": created, "updated": updated, "total": created + updated}
