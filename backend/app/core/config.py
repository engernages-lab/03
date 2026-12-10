"""Centralised, environment-driven configuration.

All settings are read from environment variables (optionally via a local
``.env`` file) with the ``POCKETSCORE_`` prefix.  Nothing secret is ever
hard-coded and ``.env`` is git-ignored.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import List, Optional
from urllib.parse import urlparse

from pydantic import Field, field_validator
from pydantic_settings import (
    BaseSettings,
    DotEnvSettingsSource,
    EnvSettingsSource,
    SettingsConfigDict,
)

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent

# Fields that accept a comma separated list in the environment.
CSV_FIELDS = frozenset({"cors_origins", "allowed_audio_extensions", "allowed_midi_extensions", "trusted_proxy_cidrs"})


class _CsvEnvSource(EnvSettingsSource):
    def prepare_field_value(self, field_name, field, value, value_is_complex):
        if field_name in CSV_FIELDS and isinstance(value, str):
            return value
        return super().prepare_field_value(field_name, field, value, value_is_complex)


class _CsvDotEnvSource(DotEnvSettingsSource):
    def prepare_field_value(self, field_name, field, value, value_is_complex):
        if field_name in CSV_FIELDS and isinstance(value, str):
            return value
        return super().prepare_field_value(field_name, field, value, value_is_complex)


class Settings(BaseSettings):
    """Runtime configuration for the PocketScore AI API."""

    model_config = SettingsConfigDict(
        env_prefix="POCKETSCORE_",
        env_file=(str(BACKEND_DIR / ".env"), str(PROJECT_ROOT / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        # `model_preload` is a legitimate setting; relax the pydantic "model_"
        # protected namespace so it does not warn on every import.
        protected_namespaces=("settings_",),
    )

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls,
        init_settings,
        env_settings,
        dotenv_settings,
        file_secret_settings,
    ):
        """Read CSV list fields as plain strings.

        pydantic-settings 2.2 json-decodes complex fields *before* validators,
        so ``POCKETSCORE_CORS_ORIGINS=a,b`` would crash at import time. The
        subclasses below hand the raw string to ``_split_csv`` instead.
        """
        return (
            init_settings,
            _CsvEnvSource(settings_cls),
            _CsvDotEnvSource(settings_cls),
            file_secret_settings,
        )

    # -- application -------------------------------------------------------
    app_name: str = "PocketScore AI"
    app_version: str = "1.0.0a1"
    release_stage: str = "V1.0-A"
    environment: str = "development"  # development | test | staging | production
    debug: bool = True
    api_v1_prefix: str = "/api/v1"

    # -- server ------------------------------------------------------------    host: str = "127.0.0.1"
    port: int = 8000
    cors_origins: List[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ]
    )
    # Explicit CORS allowlists: no wildcards while credentials are enabled.
    cors_allow_methods: List[str] = Field(
        default_factory=lambda: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    )
    cors_allow_headers: List[str] = Field(
        default_factory=lambda: [
            "Authorization",
            "Content-Type",
            "Accept",
            "Range",
            "If-Range",
            "X-Requested-With",
            "X-Request-ID",
        ]
    )

    # -- rate limiting (C.2.3.4.3) -----------------------------------------
    # Independent from the access gate: this one limits ordinary API traffic.
    # None = follow the environment: on for staging/production, off for test so
    # the suite is not throttled by its own request volume. A rate-limit test
    # turns it on explicitly.
    rate_limit_enabled: Optional[bool] = None
    rate_limit_requests: int = 120
    rate_limit_window_seconds: float = 60.0
    upload_rate_limit_requests: int = 10
    upload_rate_limit_window_seconds: float = 60.0
    transcription_rate_limit_requests: int = 5
    transcription_rate_limit_window_seconds: float = 60.0
    waveform_rate_limit_requests: int = 60
    waveform_rate_limit_window_seconds: float = 60.0
    rate_limit_max_keys: int = 10000
    # Peers inside these ranges may supply X-Forwarded-For. Anything else is
    # ignored, otherwise a client could rotate a forged IP per request.
    trusted_proxy_cidrs: List[str] = Field(
        default_factory=lambda: [
            "127.0.0.1/32", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
        ]
    )

    @property
    def rate_limiting_enabled(self) -> bool:
        if self.rate_limit_enabled is not None:
            return bool(self.rate_limit_enabled)
        return self.environment not in {"test"}

    # -- security headers --------------------------------------------------
    content_security_policy: str = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; "
        "connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; "
        "frame-ancestors 'none'"
    )
    enable_hsts: bool = False
    hsts_max_age_seconds: int = 31536000

    # -- persistence -------------------------------------------------------
    database_url: str = "sqlite:///./data/pocketscore.db"
    storage_dir: str = "./data/storage"
    migration_enabled: bool = True

    # -- uploads -----------------------------------------------------------
    max_upload_mb: int = 100
    # Hard ceiling for transcription input; keeps model runtime bounded.
    max_audio_duration_seconds: int = 600
    allowed_audio_extensions: List[str] = Field(
        default_factory=lambda: [".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus"]
    )
    allowed_midi_extensions: List[str] = Field(
        default_factory=lambda: [".mid", ".midi"]
    )

    # -- security ----------------------------------------------------------
    # Fernet key used to encrypt third-party tokens at rest.  When unset a
    # key is derived from a machine-local file so development keeps working.
    token_encryption_key: Optional[str] = None
    session_secret: str = "change-me-in-production"
    allow_private_network_sources: bool = True  # Navidrome/LAN servers
    ffprobe_timeout_seconds: int = 60

    # -- user authentication (R.4.3 B1) -----------------------------------
    # Real per-user accounts exist now, so the access gate is no longer the only
    # wall: mode=auto requires an authenticated user in staging/production and
    # leaves development/test open (the existing suite and a local checkout keep
    # working). ``off`` is refused in staging/production.
    auth_mode: str = "auto"  # auto | required | off
    session_ttl_hours: int = 12
    # First-run bootstrap: when a hardened environment has no users yet, one
    # account is created from these values so the operator can log in at all.
    bootstrap_user: Optional[str] = None
    bootstrap_password: Optional[str] = None

    # -- staging access gate (V1.1-C.2.2) ---------------------------------
    # The gate remains as a second wall in front of everything (it also protects
    # /docs); it is NOT a substitute for per-user authentication.
    access_gate_mode: str = "auto"  # auto | token | basic | off
    access_gate_token: Optional[str] = None
    access_gate_user: Optional[str] = None
    access_gate_password: Optional[str] = None

    # -- inference capacity (C.2) -----------------------------------------
    # One CPU inference at a time is the safe default: a single job peaks at
    # ~262 MB, so concurrency multiplies memory without adding throughput.
    max_concurrent_inferences: int = 1
    # How long a job may wait for a free inference slot before returning 503.
    inference_queue_timeout_seconds: int = 30
    # Wall-clock budget for one inference; exceeding it marks the job failed.
    inference_timeout_seconds: int = 300
    # Load the model (and run one warm-up inference) during startup.
    model_preload: bool = False

    # -- logging -----------------------------------------------------------
    log_level: str = "INFO"
    log_json: bool = False

    # -- static frontend (single-service deployment) -----------------------
    # When frontend/dist exists it is served from "/" so one container can host
    # both the API and the SPA. Disable to host the frontend separately.
    serve_frontend: bool = True
    # Where the built SPA lives. In the repository that is <repo>/frontend/dist,
    # but inside the container the app sits at /app while the bundle is copied to
    # /app/frontend/dist, so PROJECT_ROOT resolves to "/" and the default lookup
    # misses. Setting this explicitly (Dockerfile does) or falling back to
    # BACKEND_DIR keeps the single-service deploy working.
    frontend_dist_dir: Optional[str] = None

    # -- third party credentials (all optional; integrations degrade
    #    gracefully when absent) -------------------------------------------
    navidrome_default_url: Optional[str] = None
    apple_music_team_id: Optional[str] = None
    apple_music_key_id: Optional[str] = None
    apple_music_private_key_path: Optional[str] = None
    apple_music_storefront: str = "us"
    spotify_client_id: Optional[str] = None
    spotify_client_secret: Optional[str] = None
    spotify_redirect_uri: Optional[str] = None

    # -- derived paths -----------------------------------------------------
    @property
    def storage_path(self) -> Path:
        return self._resolve(self.storage_dir)

    @property
    def audio_path(self) -> Path:
        return self.storage_path / "audio"

    @property
    def artwork_path(self) -> Path:
        return self.storage_path / "artwork"

    @property
    def upload_path(self) -> Path:
        return self.storage_path / "uploads"

    @property
    def midi_path(self) -> Path:
        return self.storage_path / "midi"

    @property
    def is_test(self) -> bool:
        return self.environment.lower() == "test"

    @property
    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    @property
    def is_staging(self) -> bool:
        return self.environment.lower() == "staging"

    @property
    def requires_hardened_secrets(self) -> bool:
        """Staging and production must not run on placeholder secrets."""
        return self.is_staging or self.is_production

    @property
    def authentication_required(self) -> bool:
        """True when every request must resolve to a real user."""
        mode = (self.auth_mode or "auto").strip().lower()
        if mode == "required":
            return True
        if mode == "off":
            return False
        return self.requires_hardened_secrets

    def validate_hardened_secrets(self) -> list[str]:
        """Return the configuration problems that must block a hardened boot.

        Called from the app factory rather than a field validator so that unit
        tests may construct ``Settings`` freely; a *running* staging/production
        service refuses to start with placeholder secrets.
        """
        if not self.requires_hardened_secrets:
            return []
        problems: list[str] = []
        if not self.session_secret or self.session_secret == "change-me-in-production":
            problems.append(
                "POCKETSCORE_SESSION_SECRET must be set to a random value of at least 32 characters"
            )
        elif len(self.session_secret) < 32:
            problems.append("POCKETSCORE_SESSION_SECRET must be at least 32 characters long")
        if not self.token_encryption_key:
            problems.append(
                "POCKETSCORE_TOKEN_ENCRYPTION_KEY must be set (tokens would be lost on redeploy)"
            )
        for origin in self.cors_origins:
            if origin != "*":
                parsed = urlparse(origin)
                if (
                    parsed.scheme not in {"http", "https"}
                    or not parsed.netloc
                    or parsed.username
                    or parsed.password
                    or parsed.path not in {"", "/"}
                    or parsed.query
                    or parsed.fragment
                ):
                    problems.append(
                        f"POCKETSCORE_CORS_ORIGINS entry {origin!r} is not a scheme://host[:port] origin"
                    )
        if "*" in self.cors_origins:
            problems.append("POCKETSCORE_CORS_ORIGINS must not contain '*' when credentials are allowed")
        if self.allow_private_network_sources:
            problems.append(
                "POCKETSCORE_ALLOW_PRIVATE_NETWORK_SOURCES must be false outside a trusted LAN"
            )
        gate_mode = (self.access_gate_mode or "auto").strip().lower()
        if gate_mode not in {"auto", "token", "basic", "off"}:
            problems.append("POCKETSCORE_ACCESS_GATE_MODE must be one of auto|token|basic|off")
        auth_mode = (self.auth_mode or "auto").strip().lower()
        if auth_mode not in {"auto", "required", "off"}:
            problems.append("POCKETSCORE_AUTH_MODE must be one of auto|required|off")
        elif auth_mode == "off":
            problems.append(
                "POCKETSCORE_AUTH_MODE=off is not allowed in staging/production: user resources "
                "must be attributable to an authenticated owner"
            )
        if self.session_ttl_hours <= 0:
            problems.append("POCKETSCORE_SESSION_TTL_HOURS must be positive")
        if gate_mode == "off":
            problems.append(
                "POCKETSCORE_ACCESS_GATE_MODE=off is not allowed in staging/production: the "
                "credential wall must stay in front of the API"
            )
        elif gate_mode == "token" and not self.access_gate_token:
            problems.append("POCKETSCORE_ACCESS_GATE_TOKEN is required when the gate mode is token")
        elif gate_mode == "basic":
            if not (self.access_gate_user and self.access_gate_password):
                problems.append(
                    "POCKETSCORE_ACCESS_GATE_USER and POCKETSCORE_ACCESS_GATE_PASSWORD are both "
                    "required when the gate mode is basic"
                )
        elif gate_mode == "auto" and not (
            self.access_gate_token or (self.access_gate_user and self.access_gate_password)
        ):
            problems.append(
                "no access gate credential configured: this API has no user authentication yet, so "
                "staging/production refuses to start without POCKETSCORE_ACCESS_GATE_TOKEN or "
                "POCKETSCORE_ACCESS_GATE_USER/PASSWORD"
            )
        return problems

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def frontend_dist_path(self) -> Optional[Path]:
        """Directory holding the built SPA, or None when there is no bundle."""
        if self.frontend_dist_dir:
            explicit = self._resolve(self.frontend_dist_dir)
            return explicit if explicit.is_dir() else None
        for candidate in (PROJECT_ROOT / "frontend" / "dist", BACKEND_DIR / "frontend" / "dist"):
            if candidate.is_dir():
                return candidate
        return None

    def _resolve(self, raw: str) -> Path:
        p = Path(raw).expanduser()
        if not p.is_absolute():
            p = (BACKEND_DIR / p).resolve()
        return p

    def verify_runtime_writable(self) -> None:
        """Fail fast when the data directory is not writable by this process.

        The container runs as a non-root uid, and a pre-existing volume may be
        owned by a different uid/gid. Without this check the first symptom is an
        opaque SQLite "unable to open database file" during startup; with it the
        log names the directory, the effective uid/gid and the fix.
        """
        import os
        import uuid as _uuid

        target = self.storage_path
        try:
            target.mkdir(parents=True, exist_ok=True)
            probe = target / f".write-probe-{_uuid.uuid4().hex[:8]}"
            probe.write_bytes(b"ok")
            probe.unlink()
        except OSError as exc:
            raise RuntimeError(
                f"storage directory {target} is not writable by uid={os.getuid() if hasattr(os, 'getuid') else '?'} "
                f"gid={os.getgid() if hasattr(os, 'getgid') else '?'}: {exc}. The container runs as uid 10001; an "
                "existing volume must be owned by 10001:10001 (one-off migration), never chowned recursively on boot."
            ) from exc

    def ensure_directories(self) -> None:
        """Create every storage directory the application writes to."""
        for path in (
            self.storage_path,
            self.audio_path,
            self.artwork_path,
            self.upload_path,
            self.midi_path,
        ):
            path.mkdir(parents=True, exist_ok=True)
        db_file = self.sqlite_file_path
        if db_file is not None:
            db_file.parent.mkdir(parents=True, exist_ok=True)

    @property
    def sqlite_file_path(self) -> Optional[Path]:
        if not self.database_url.startswith("sqlite"):
            return None
        _, _, raw = self.database_url.partition(":///")
        if not raw or raw == ":memory:":
            return None
        return self._resolve(raw)

    @field_validator("environment")
    @classmethod
    def _validate_environment(cls, value: str) -> str:
        allowed = {"development", "test", "staging", "production", "prod"}
        normalised = value.strip().lower()
        if normalised not in allowed:
            raise ValueError(f"environment must be one of {sorted(allowed)}")
        return normalised

    @field_validator("cors_origins", "allowed_audio_extensions", "allowed_midi_extensions", mode="before")
    @classmethod
    def _split_csv(cls, value):
        """Accept ``a,b,c`` (preferred) or a JSON list for compatibility."""
        if isinstance(value, str):
            text = value.strip()
            if text.startswith("["):
                try:
                    import json

                    parsed = json.loads(text)
                    if isinstance(parsed, list):
                        return [str(item).strip() for item in parsed if str(item).strip()]
                except ValueError:
                    pass
            return [item.strip() for item in text.split(",") if item.strip()]
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


def reset_settings_cache() -> None:
    """Used by tests that need to rebuild settings from a fresh environment."""
    get_settings.cache_clear()


settings = get_settings()

__all__ = ["Settings", "get_settings", "reset_settings_cache", "settings", "BACKEND_DIR", "PROJECT_ROOT"]
