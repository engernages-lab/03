"""Pytest configuration for the PocketScore AI backend.

Every test session runs against a throwaway SQLite database and a temporary
storage directory so tests never touch developer data.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_TMP = Path(tempfile.mkdtemp(prefix="pocketscore-tests-"))
os.environ.setdefault("POCKETSCORE_ENVIRONMENT", "test")
os.environ.setdefault("POCKETSCORE_DATABASE_URL", f"sqlite:///{(_TMP / 'test.db').as_posix()}")
os.environ.setdefault("POCKETSCORE_STORAGE_DIR", str(_TMP / "storage"))
os.environ.setdefault("POCKETSCORE_LOG_LEVEL", "WARNING")


@pytest.fixture(scope="session")
def tmp_root() -> Path:
    return _TMP


@pytest.fixture(autouse=True)
def _isolate_settings_cache():
    """Give every test a settings object built from *its own* environment.

    ``get_settings`` is lru_cached. A suite that boots a hardened instance
    (auth required, gate token mode) leaves that hardened object cached even
    after monkeypatch restores the variables, so the next test's request would
    be authenticated-required against a perfectly normal app. Dropping the
    cache before and after each test keeps the suites independent.
    """
    from app.core.config import get_settings

    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


@pytest.fixture(scope="session")
def app_module():
    # Build a dedicated instance instead of reusing ``app.main.app``.
    #
    # ``app.main`` also exposes a module-level ``app`` created at import time
    # with whatever configuration happened to be active then. Several suites
    # deliberately boot hardened instances (auth required, gate token mode), so
    # if one of them imports ``app.main`` first, the shared singleton stays
    # hardened and every later test that uses ``client`` would get 401s. The
    # factory is the supported entry point, and it reads the environment this
    # file set up (test DB, temp storage, gate off).
    #
    # ``Settings`` is cached, and a hardened suite leaves the *cached* object
    # pointing at its own environment even after monkeypatch restores the
    # variables - so the cache is dropped before the shared app is built.
    from app.core.config import get_settings

    get_settings.cache_clear()

    from app.main import create_app

    return create_app()


@pytest.fixture(scope="session")
def client(app_module):
    from fastapi.testclient import TestClient

    with TestClient(app_module) as c:
        yield c


@pytest.fixture()
def db_session():
    from app.core.db import get_session_factory, init_db

    init_db()
    session = get_session_factory()()
    try:
        yield session
    finally:
        session.rollback()
        session.close()
