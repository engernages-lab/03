"""Unified music library endpoints: tracks, uploads, playlists, favourites."""

from __future__ import annotations

import json
import shutil
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import current_owner_id
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import PayloadTooLargeError, ValidationAppError
from app.core.paths import sanitize_upload_filename
from app.core.timeutils import utc_iso
from app.models.source import MusicSourceRecord
from app.schemas.common import Page
from app.services import library
from app.services.audio import assets as audio_assets
from app.services.audio import probe as probe_service

#: same streaming chunk size as the audio upload endpoint (LIB.2 D7).
CHUNK_SIZE = 256 * 1024

router = APIRouter()


class TrackOut(BaseModel):
    track_id: str
    source_id: str
    source_provider: str
    external_track_id: str
    title: str
    artist: str
    album: str
    duration: float
    artwork: Optional[str]
    source_url: Optional[str]
    availability: str
    metadata: Dict[str, Any]
    canonical_group_id: Optional[str]
    stream_url: Optional[str]
    is_local: bool
    play_count: int
    is_favorite: bool = False


class PlaylistCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)


class HistoryCreate(BaseModel):
    track_id: str
    position: float = Field(default=0.0, ge=0.0)
    completed: bool = False


def _track_out(session: Session, record, owner_id: Optional[str] = None) -> TrackOut:
    source = session.get(MusicSourceRecord, record.source_id)
    return TrackOut(
        track_id=record.id,
        source_id=record.source_id,
        source_provider=source.provider if source else "unknown",
        external_track_id=record.external_track_id,
        title=record.title,
        artist=record.artist,
        album=record.album,
        duration=record.duration,
        artwork=record.artwork,
        source_url=record.source_url,
        availability=record.availability,
        metadata=json.loads(record.metadata_json) if record.metadata_json else {},
        canonical_group_id=record.canonical_group_id,
        stream_url=record.stream_url,
        is_local=record.is_local,
        play_count=record.play_count,
        is_favorite=library.is_favorite(session, record.id, owner_id=owner_id),
    )


@router.get("/tracks", response_model=Page[TrackOut])
def list_tracks(
    q: Optional[str] = Query(default=None, max_length=200),
    source_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Page[TrackOut]:
    rows, total = library.list_tracks(
        db, query=q, source_id=source_id, limit=limit, offset=offset, owner_id=owner_id
    )
    return Page(
        items=[_track_out(db, r, owner_id) for r in rows], total=total, limit=limit, offset=offset
    )


@router.get("/tracks/{track_id}", response_model=TrackOut)
def get_track(
    track_id: str,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> TrackOut:
    return _track_out(db, library.get_track(db, track_id, owner_id=owner_id), owner_id)


@router.post("/import", response_model=TrackOut, status_code=status.HTTP_201_CREATED)
async def import_local_audio(
    request: Request,
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    artist: Optional[str] = Form(default=None),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> TrackOut:
    """Upload an audio file into the local library (explicit user action only).

    Streams to disk with the same running size cap as ``/audio/upload`` (LIB.2
    D7): no whole-file ``await file.read()`` buffer, and the asset plus the
    track it becomes always carry the same server-side ``owner_id``.
    """
    settings = get_settings()
    limit = settings.max_upload_bytes

    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit * 1.05:
        raise PayloadTooLargeError(
            f"file exceeds the {settings.max_upload_mb}MB limit",
            details={"limit_mb": settings.max_upload_mb, "declared_mb": round(int(declared) / 1048576, 2)},
        )

    filename = sanitize_upload_filename(file.filename, fallback="upload.bin")
    probe_service.validate_extension(filename)

    tmp_dir = Path(tempfile.mkdtemp(prefix="pocketscore-import-"))
    tmp_path = tmp_dir / f"import{Path(filename).suffix.lower()}"
    try:
        written = 0
        with open(tmp_path, "wb") as handle:
            while True:
                chunk = await file.read(CHUNK_SIZE)
                if not chunk:
                    break
                written += len(chunk)
                if written > limit:
                    raise PayloadTooLargeError(
                        f"file exceeds the {settings.max_upload_mb}MB limit",
                        details={"limit_mb": settings.max_upload_mb},
                    )
                handle.write(chunk)
        if written == 0:
            raise ValidationAppError("uploaded file is empty", code="AUDIO_PROBE_FAILED")
        asset, _created = audio_assets.ingest_audio_from_path(
            db, tmp_path, filename, title=title, artist=artist, owner_id=owner_id
        )
        track = library.register_local_asset(db, asset, owner_id=owner_id)
        return _track_out(db, track, owner_id)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.get("/stats")
def stats(
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    library.ensure_local_source(db)
    return library.library_stats(db, owner_id=owner_id)


@router.get("/albums")
def albums(
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    """Album view derived from the unified track index (owner-filtered)."""
    return library.list_albums(db, limit=limit, owner_id=owner_id)


@router.get("/artists")
def artists(
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    """Artist view derived from the same owner-filtered track set."""
    return library.list_artists(db, limit=limit, owner_id=owner_id)


# -- favourites ------------------------------------------------------------

@router.get("/favorites", response_model=Page[TrackOut])
def favorites(
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Page[TrackOut]:
    rows, total = library.list_favorites(db, limit=limit, offset=offset, owner_id=owner_id)
    return Page(
        items=[_track_out(db, r, owner_id) for r in rows], total=total, limit=limit, offset=offset
    )


@router.post("/favorites/{track_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def add_favorite(
    track_id: str,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Response:
    library.add_favorite(db, track_id, owner_id=owner_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/favorites/{track_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def remove_favorite(
    track_id: str,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Response:
    library.remove_favorite(db, track_id, owner_id=owner_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# -- playlists -------------------------------------------------------------

@router.get("/playlists")
def playlists(
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    rows = library.list_playlists(db, owner_id=owner_id)
    return {
        "items": [
            {
                "playlist_id": record.id,
                "name": record.name,
                "description": record.description,
                "artwork": record.artwork,
                "track_count": len(library.playlist_tracks(db, record.id, owner_id=owner_id)),
                "source_id": record.source_id,
                "is_user_owned": record.is_user_owned,
                "created_at": utc_iso(record.created_at),
            }
            for record in rows
        ],
        "total": len(rows),
    }


@router.post("/playlists", status_code=status.HTTP_201_CREATED)
def create_playlist(
    payload: PlaylistCreate,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    record = library.create_playlist(db, payload.name, payload.description, owner_id=owner_id)
    return {
        "playlist_id": record.id,
        "name": record.name,
        "description": record.description,
        "track_count": 0,
        "created_at": utc_iso(record.created_at),
    }


@router.get("/playlists/{playlist_id}/tracks", response_model=Page[TrackOut])
def playlist_tracks(
    playlist_id: str,
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Page[TrackOut]:
    rows = library.playlist_tracks(db, playlist_id, owner_id=owner_id)
    window = rows[offset : offset + limit]
    return Page(
        items=[_track_out(db, r, owner_id) for r in window],
        total=len(rows),
        limit=limit,
        offset=offset,
    )


@router.post("/playlists/{playlist_id}/tracks/{track_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def add_playlist_track(
    playlist_id: str,
    track_id: str,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Response:
    library.add_to_playlist(db, playlist_id, track_id, owner_id=owner_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/playlists/{playlist_id}/tracks/{track_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def remove_playlist_track(
    playlist_id: str,
    track_id: str,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Response:
    library.remove_from_playlist(db, playlist_id, track_id, owner_id=owner_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/playlists/{playlist_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_playlist(
    playlist_id: str,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Response:
    library.delete_playlist(db, playlist_id, owner_id=owner_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# -- history ---------------------------------------------------------------

@router.get("/history")
def history(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    rows = library.list_history(db, limit=limit, offset=offset, owner_id=owner_id)
    return {
        "items": [
            {
                "history_id": entry.id,
                "played_at": utc_iso(entry.played_at),
                "position": entry.position_seconds,
                "completed": entry.completed,
                "track": _track_out(db, track, owner_id),
            }
            for entry, track in rows
        ],
        "total": len(rows),
    }


@router.post("/history", status_code=status.HTTP_201_CREATED)
def add_history(
    payload: HistoryCreate,
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    entry = library.record_play(
        db, payload.track_id, payload.position, payload.completed, owner_id=owner_id
    )
    return {"history_id": entry.id, "played_at": utc_iso(entry.played_at)}


@router.delete("/history", status_code=status.HTTP_200_OK)
def clear_history(
    db: Session = Depends(get_db),
    owner_id: Optional[str] = Depends(current_owner_id),
) -> Dict[str, Any]:
    removed = library.clear_history(db, owner_id=owner_id)
    return {"removed": removed}
