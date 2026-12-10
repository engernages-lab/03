"""Audio asset ingestion: validation, hashing, storage, metadata, artwork."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import NotFoundError, PayloadTooLargeError, ValidationAppError
from app.core.logging import get_logger
from app.core.paths import ensure_within, safe_resolve_storage_path, sanitize_upload_filename
from app.models.audio import AudioAssetRecord
from app.schemas.music_document import new_id
from app.services import ownership
from app.services.audio.probe import (
    MIME_TYPES,
    analyse,
    decode_mono,
    normalize_peak,
    probe_audio,
    validate_extension,
    verify_decodable,
    waveform_buckets,
)

logger = get_logger("pocketscore.audio.assets")


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(chunk_size), b""):
            digest.update(chunk)
    return digest.hexdigest()


def extract_tags(path: Path) -> Dict[str, Any]:
    """Read tags and embedded artwork with mutagen (best effort)."""
    tags: Dict[str, Any] = {
        "title": None, "artist": None, "album": None, "artwork": None, "artwork_mime": None,
    }
    try:
        import mutagen
    except ImportError:  # pragma: no cover
        return tags

    try:
        audio = mutagen.File(str(path), easy=True)
    except Exception:
        return tags
    if audio is None:
        return tags

    def _first(key: str) -> Optional[str]:
        value = audio.tags.get(key) if audio.tags else None
        if isinstance(value, list) and value:
            return str(value[0])[:255]
        return str(value)[:255] if value else None

    try:
        tags["title"] = _first("title")
        tags["artist"] = _first("artist")
        tags["album"] = _first("album")
    except Exception:  # pragma: no cover - malformed tags
        pass

    artwork = _extract_artwork(path)
    if artwork is not None:
        blob, mime = artwork
        tags["artwork"] = blob
        tags["artwork_mime"] = mime
    return tags


def _extract_artwork(path: Path) -> Optional[Tuple[bytes, str]]:
    try:
        import mutagen
        from mutagen.flac import FLAC
        from mutagen.id3 import ID3
        from mutagen.mp4 import MP4
        from mutagen.oggvorbis import OggVorbis

        _ = mutagen  # presence check only
    except ImportError:  # pragma: no cover
        return None

    suffix = path.suffix.lower()
    try:
        if suffix == ".mp3":
            tags = ID3(str(path))
            for frame in tags.values():
                if frame.FrameID == "APIC":
                    return bytes(frame.data), frame.mime or "image/jpeg"
        elif suffix == ".flac":
            flac = FLAC(str(path))
            if flac.pictures:
                picture = flac.pictures[0]
                return bytes(picture.data), picture.mime or "image/jpeg"
        elif suffix in (".m4a", ".mp4"):
            mp4 = MP4(str(path))
            covers = mp4.tags.get("covr") if mp4.tags else None
            if covers:
                return bytes(covers[0]), "image/jpeg"
        elif suffix == ".ogg":
            ogg = OggVorbis(str(path))
            raw = ogg.get("metadata_block_picture")
            if raw:
                from mutagen.flac import Picture

                picture = Picture(base64.b64decode(raw[0]))
                return bytes(picture.data), picture.mime or "image/jpeg"
    except Exception:  # pragma: no cover - best effort
        return None
    return None


def _store_artwork(sha: str, blob: bytes, mime: str) -> str:
    settings = get_settings()
    ext = ".jpg" if "jpeg" in (mime or "") or "jpg" in (mime or "") else ".png"
    target = settings.artwork_path / f"{sha}{ext}"
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        target.write_bytes(blob)
    return f"/static/artwork/{target.name}"


def ingest_audio(
    session: Session,
    data: bytes,
    filename: str,
    *,
    source_id: Optional[str] = None,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Tuple[AudioAssetRecord, bool]:
    """Store an uploaded audio file that is already in memory.

    Prefer :func:`ingest_audio_from_path` for HTTP uploads: it keeps the bytes on
    disk from the first chunk instead of materialising the whole file in RAM.
    """
    settings = get_settings()
    settings.ensure_directories()

    ext = validate_extension(filename)
    if len(data) == 0:
        raise ValidationAppError("uploaded file is empty", code="AUDIO_PROBE_FAILED")
    if len(data) > settings.max_upload_bytes:
        raise PayloadTooLargeError(
            f"file exceeds the {settings.max_upload_mb}MB limit",
            details={"limit_mb": settings.max_upload_mb, "size_mb": round(len(data) / 1048576, 2)},
        )

    checksum = _sha256(data)
    existing = _find_owned_by_checksum(session, checksum, owner_id)
    if existing is not None:
        logger.info("audio asset deduplicated by checksum (%s)", checksum[:12])
        return existing, False

    target_dir = settings.audio_path / checksum[:2]
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / f"{checksum}{ext}"
    target.write_bytes(data)
    return _finalise_asset(
        session,
        target,
        checksum=checksum,
        ext=ext,
        size_bytes=len(data),
        filename=filename,
        source_id=source_id,
        title=title,
        artist=artist,
        owner_id=owner_id,
    )


def _find_owned_by_checksum(
    session: Session, checksum: str, owner_id: Optional[str]
) -> Optional[AudioAssetRecord]:
    """Content-addressed dedup, scoped to the caller.

    Reusing another user's row would hand them this upload's id (and its
    metadata) as a "deduplicated" result, so the lookup is owner-scoped whenever
    ownership is enforced. The bytes on disk are still shared by content hash.
    """
    stmt = select(AudioAssetRecord).where(AudioAssetRecord.checksum_sha256 == checksum)
    stmt = ownership.filter_query(stmt, AudioAssetRecord, owner_id)
    return session.execute(stmt).scalars().first()


def ingest_audio_from_path(
    session: Session,
    source_path: Path,
    filename: str,
    *,
    source_id: Optional[str] = None,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Tuple[AudioAssetRecord, bool]:
    """Store an audio file that is already on disk (streamed upload path).

    The bytes never live in Python memory: the caller streams the request into a
    temporary file with a running size cap, and this function hashes, dedupes and
    moves that file into the content-addressed store.
    """
    settings = get_settings()
    settings.ensure_directories()

    ext = validate_extension(filename)
    size_bytes = source_path.stat().st_size
    if size_bytes == 0:
        raise ValidationAppError("uploaded file is empty", code="AUDIO_PROBE_FAILED")
    if size_bytes > settings.max_upload_bytes:
        raise PayloadTooLargeError(
            f"file exceeds the {settings.max_upload_mb}MB limit",
            details={
                "limit_mb": settings.max_upload_mb,
                "size_mb": round(size_bytes / 1048576, 2),
            },
        )

    checksum = _sha256_file(source_path)
    existing = _find_owned_by_checksum(session, checksum, owner_id)
    if existing is not None:
        logger.info("audio asset deduplicated by checksum (%s)", checksum[:12])
        return existing, False

    target_dir = settings.audio_path / checksum[:2]
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / f"{checksum}{ext}"
    try:
        os.replace(source_path, target)  # same volume: atomic rename
    except OSError:  # pragma: no cover - cross-device fallback
        shutil.copyfile(source_path, target)
        source_path.unlink(missing_ok=True)
    return _finalise_asset(
        session,
        target,
        checksum=checksum,
        ext=ext,
        size_bytes=size_bytes,
        filename=filename,
        source_id=source_id,
        title=title,
        artist=artist,
        owner_id=owner_id,
    )


def _finalise_asset(
    session: Session,
    target: Path,
    *,
    checksum: str,
    ext: str,
    size_bytes: int,
    filename: str,
    source_id: Optional[str],
    title: Optional[str],
    artist: Optional[str],
    owner_id: Optional[str] = None,
) -> Tuple[AudioAssetRecord, bool]:
    """Probe, validate and register an audio file already in the store."""
    settings = get_settings()

    probe = probe_audio(target)
    verify_decodable(target, probe.duration)
    limit_seconds = get_settings().max_audio_duration_seconds
    if limit_seconds and probe.duration > limit_seconds:
        # Remove the file we just wrote: the upload is rejected, not kept.
        target.unlink(missing_ok=True)
        raise ValidationAppError(
            f"audio is longer than the {limit_seconds}s limit",
            code="AUDIO_TOO_LONG",
            status_code=422,
            details={"duration": round(probe.duration, 2), "limit_seconds": limit_seconds},
        )
    tags = extract_tags(target)

    artwork_path = None
    if tags.get("artwork"):
        artwork_path = _store_artwork(checksum, tags["artwork"], tags.get("artwork_mime") or "image/jpeg")

    record = AudioAssetRecord(
        id=new_id(),
        filename=sanitize_upload_filename(filename or target.name)[:255],
        # forward slashes keep the row portable between Windows dev and Linux prod
        stored_path=target.relative_to(settings.storage_path).as_posix(),
        mime=MIME_TYPES.get(ext, "application/octet-stream"),
        ext=ext,
        size_bytes=size_bytes,
        duration=round(probe.duration, 4),
        sample_rate=probe.sample_rate,
        channels=probe.channels,
        bitrate=probe.bitrate,
        codec=probe.codec,
        checksum_sha256=checksum,
        artwork_path=artwork_path,
        title=(title or tags.get("title") or Path(filename).stem)[:255],
        artist=(artist or tags.get("artist") or "未知艺人")[:255],
        source_id=source_id,
        analysis_json=json.dumps(probe.as_dict(), ensure_ascii=False),
    )
    record.owner_id = owner_id if ownership.enforce() else None
    session.add(record)
    session.commit()
    return record, True


def absolute_path(record: AudioAssetRecord) -> Path:
    """Canonical path for an asset, guaranteed to stay inside the storage root.

    `stored_path` is server-generated, but a corrupted or tampered row must not
    turn into an arbitrary read/delete, so resolution goes through the shared
    boundary check (V1.1-C.2.3.4.2). Missing files are allowed here because the
    callers report their own 404/410; the parent boundary is still validated.
    """
    settings = get_settings()
    return safe_resolve_storage_path(
        settings.storage_path, record.stored_path, allow_missing=True
    )


def get_asset(
    session: Session, asset_id: str, *, owner_id: Optional[str] = None
) -> AudioAssetRecord:
    record = session.get(AudioAssetRecord, asset_id)
    if record is None:
        raise NotFoundError(
            f"audio asset {asset_id!r} not found", code="AUDIO_ASSET_NOT_FOUND"
        )
    # A different owner must look exactly like a missing asset (R.4.3 B2).
    return ownership.assert_owned(
        record, owner_id, code="AUDIO_ASSET_NOT_FOUND", message=f"audio asset {asset_id!r} not found"
    )


def list_assets(
    session: Session,
    *,
    limit: int = 50,
    offset: int = 0,
    query: Optional[str] = None,
    owner_id: Optional[str] = None,
) -> Tuple[List[AudioAssetRecord], int]:
    from sqlalchemy import func

    stmt = select(AudioAssetRecord)
    count_stmt = select(func.count()).select_from(AudioAssetRecord)
    stmt = ownership.filter_query(stmt, AudioAssetRecord, owner_id)
    count_stmt = ownership.filter_query(count_stmt, AudioAssetRecord, owner_id)
    if query:
        like = f"%{query.strip()}%"
        condition = AudioAssetRecord.filename.ilike(like) | AudioAssetRecord.title.ilike(like)
        stmt = stmt.where(condition)
        count_stmt = count_stmt.where(condition)
    stmt = stmt.order_by(AudioAssetRecord.created_at.desc()).limit(limit).offset(offset)
    rows = list(session.execute(stmt).scalars())
    total = int(session.execute(count_stmt).scalar_one())
    return rows, total


def delete_asset(session: Session, asset_id: str, *, owner_id: Optional[str] = None) -> None:
    record = get_asset(session, asset_id, owner_id=owner_id)
    # Resolve before the row disappears: a tampered stored_path must raise here
    # rather than after the database row is already gone.
    path = ensure_within(get_settings().storage_path, absolute_path(record))
    session.delete(record)
    session.commit()
    try:
        if path.exists():
            path.unlink()
    except OSError:  # pragma: no cover - file may be locked on Windows
        logger.warning("could not remove audio file %s", path)


def asset_waveform(record: AudioAssetRecord, buckets: int = 800) -> List[float]:
    audio, _sr = decode_mono(absolute_path(record))
    return waveform_buckets(audio, buckets)


def asset_analysis(record: AudioAssetRecord, *, normalise: bool = True) -> Dict[str, Any]:
    audio, sr = decode_mono(absolute_path(record))
    if normalise:
        audio = normalize_peak(audio)
    return analyse(audio, sr)


def regenerate_thumbnail(record: AudioAssetRecord) -> Optional[str]:  # pragma: no cover - utility
    path = absolute_path(record)
    tags = extract_tags(path)
    if not tags.get("artwork"):
        return None
    return _store_artwork(record.checksum_sha256, tags["artwork"], tags.get("artwork_mime") or "image/jpeg")


def copy_into_library(record: AudioAssetRecord, target: Path) -> Path:
    """Copy the stored file elsewhere (used by local library import)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(absolute_path(record), target)
    return target
