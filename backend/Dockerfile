# PocketScore AI - backend API image (Railway / Docker)
# Build from the repository root:
#   docker build -f backend/Dockerfile -t pocketscore-api .
#
# The frontend is built INSIDE the image. Previously the Dockerfile copied a
# pre-built frontend/dist, which only existed on a developer machine or in CI:
# a plain `railway up` (or any clean clone) has no dist and the build died on
# COPY. Building it here keeps the image self-contained.

# ---- stage 1: build the SPA -------------------------------------------------
FROM node:20-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS frontend

WORKDIR /web

# Lockfile-only install first so dependency layers cache independently of source.
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./

# The backend serves the bundle at the origin root (/assets, /index.html), while
# GitHub Pages serves it under /03/. Default to "/" so the containerised SPA can
# actually load its own assets; pass /03/ only when building for Pages.
ARG VITE_BASE_PATH=/
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
RUN npm run build && test -f dist/index.html

# ---- stage 2: runtime -------------------------------------------------------
# Python 3.12 (R.4.1). Both tags below currently resolve to the same Debian
# release (trixie), so this migration changes the interpreter and nothing else:
#   python:3.11-slim@sha256:7032841967... == 3.11-slim-trixie  (PYTHON_VERSION=3.11.18)
#   python:3.12-slim@sha256:5b5fe805d3... == 3.12-slim-trixie  (PYTHON_VERSION=3.12.16)
# Deliberately NOT 3.12-slim-bookworm: that would drop the base OS back to
# Debian 12, which is a separate change nobody asked for.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    POCKETSCORE_ENVIRONMENT=production \
    POCKETSCORE_HOST=0.0.0.0 \
    POCKETSCORE_STORAGE_DIR=/data/storage \
    POCKETSCORE_DATABASE_URL=sqlite:////data/pocketscore.db \
    POCKETSCORE_MODEL_PRELOAD=true \
    POCKETSCORE_FRONTEND_DIST=/app/frontend/dist

WORKDIR /app

# ffmpeg is shipped by imageio-ffmpeg (no system ffmpeg needed); soundfile and
# librosa do need libsndfile at runtime.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libsndfile1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# R.4.3.1: production install is hash-locked. The lock file is compiled from
# requirements.txt with `--generate-hashes` (comment `# via -r backend/requirements.txt`
# above each pin is the proof), so it is a complete, hash-pinned superset of the
# runtime set. Installing with --require-hashes makes every wheel's download content
# verified; a range constraint in requirements.txt could otherwise let CI and the
# image drift apart. Crucially the model package's non-TensorFlow closure
# (onnxruntime, librosa, resampy, pretty-midi, mir-eval, numba, scikit-learn,
# audioread, soundfile, ...) is all in the lock, so this is the single source of
# truth for the runtime image.
COPY backend/requirements.lock ./requirements.lock
COPY backend/requirements-model.txt ./requirements-model.txt
# The model package is installed WITHOUT its declared deps: on Linux + Python
# 3.12 basic-pitch asks for tensorflow (~600 MB) although this project runs the
# bundled nmp.onnx through onnxruntime (its non-TF closure comes from the lock).
# basic-pitch itself is deliberately OUTSIDE the hash lock (see requirements-model.txt),
# so `--no-deps` keeps its TensorFlow extra away while the lock supplies the rest.
RUN python -m pip install --upgrade pip \
    && python -m pip install --require-hashes --no-cache-dir -r requirements.lock \
    && python -m pip install --no-deps --no-cache-dir -r requirements-model.txt \
    && python -c "import basic_pitch, onnxruntime; print('basic_pitch + onnxruntime OK')" \
    && python -c "import importlib.util as u; assert u.find_spec('tensorflow') is None, 'TensorFlow leaked into the image'" \
    && python -c "from importlib.metadata import version as v; assert v('basic-pitch') == '0.4.0', 'basic-pitch version drift'" \
    && python -c "from basic_pitch import ICASSP_2022_MODEL_PATH as p; import os; assert os.path.isfile(p) and os.path.getsize(p) > 0, 'nmp.onnx missing or empty'"

COPY backend/app ./app
COPY backend/alembic ./alembic
COPY backend/alembic.ini ./alembic.ini

# One service serves both the API and the SPA.
COPY --from=frontend /web/dist ./frontend/dist

# ---- non-root runtime user (V1.1-C.2.3.4.3) --------------------------------
# The application runs as UID/GID 10001. Nothing in the image is group- or
# world-writable: /app stays root-owned and read-only for the app user, and only
# the data mount is writable.
RUN groupadd --system --gid 10001 pocketscore \
    && useradd --system --uid 10001 --gid pocketscore \
       --home-dir /app --shell /usr/sbin/nologin pocketscore

# Data lives on a volume so redeploys never touch user projects. The mount point
# must exist before the platform attaches the volume.
#
# Permissions: 0775 on /data with group pocketscore, NOT 0777. The container runs
# as gid 10001, so it can create /data/storage and /data/backups on a fresh
# volume. An existing Railway volume whose directories are owned by another
# uid/gid is NOT chowned automatically — recursive chown on every boot is exactly
# the pattern this phase forbids. See docs/operations for the one-off migration
# options and the isolated-volume evidence.
#
# NOTE: no `VOLUME ["/data"]` instruction here on purpose. Railway validates the
# Dockerfile and rejects it ("docker VOLUME is not supported, use Railway
# Volumes"), because the platform attaches volumes itself. Locally and in CI the
# volume is attached explicitly with `-v <name>:/data`, so nothing depends on the
# instruction.
RUN mkdir -p /data/storage /data/backups \
    && chown -R 10001:10001 /data \
    && chmod 0775 /data /data/storage /data/backups

# A writable tmp for the streaming upload path; mounted tmpfs in hardened runs.
# NUMBA_CACHE_DIR and HOME point here too: librosa/numba compile JIT kernels on
# first use and cache them under $HOME. As uid 10001 with a root-owned /app that
# write fails inside the inference thread, which surfaces as a reset connection
# instead of a clean error (run 46151659085).
RUN mkdir -p /app/tmp/numba /app/tmp/mpl \
    && chown -R 10001:10001 /app/tmp \
    && chmod 0700 /app/tmp

ENV TMPDIR=/app/tmp \
    HOME=/app/tmp \
    NUMBA_CACHE_DIR=/app/tmp/numba \
    MPLCONFIGDIR=/app/tmp/mpl \
    POCKETSCORE_BACKUP_DIR=/data/backups

USER 10001:10001

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD python -c "import os,urllib.request,sys; port=os.environ.get('PORT','8000'); sys.exit(0 if urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=4).status == 200 else 1)"

# Railway injects PORT; local runs fall back to 8000. `exec` keeps PID 1 as
# uvicorn so SIGTERM triggers the graceful shutdown path.
#
# Proxy trust: uvicorn may only rewrite the client address from X-Forwarded-For
# when the peer is a trusted proxy. `POCKETSCORE_TRUSTED_PROXY_IPS` defaults to
# loopback; deploying behind a platform edge that forwards from a private range
# means setting it explicitly (e.g. 10.0.0.0/8). `*` is never the default, because
# that would let any client forge an IP and bypass API rate limiting.
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --timeout-graceful-shutdown 25 --proxy-headers --forwarded-allow-ips=\"${POCKETSCORE_TRUSTED_PROXY_IPS:-127.0.0.1}\""]
