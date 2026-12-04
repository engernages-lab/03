#!/usr/bin/env bash
# Deployment gate: the staging API must be unreachable without credentials.
#
# Run this BEFORE any deployment is announced, and again right after:
#   scripts/deploy/verify-access-gate.sh <base-url> [gate-token]
#
# There are TWO independent walls and this script proves both, in order:
#
#   1. the access gate (one shared credential in front of everything)
#   2. per-user authentication (a login session, required by the API itself)
#
# A gate credential alone is NOT enough to call the API - that is the whole
# point of R.4.3 B1. Presenting only the gate token must answer 401
# AUTH_REQUIRED, and only a real login may reach the business endpoints.
#
# User credentials come from POCKETSCORE_VERIFY_USER / POCKETSCORE_VERIFY_PASSWORD
# (CI generates throwaway values for the container under test). Never pass a real
# account here and never echo the password.
#
# Failure modes it catches:
#   * gate accidentally disabled (every request succeeds) -> FAIL
#   * gate enabled but the health probes are blocked -> deployment looks unhealthy
#   * gate token configured but not honoured (typo, empty var, wrong mode)
#   * user authentication switched off so the gate is the only wall -> FAIL
#   * a session that still works after logout -> FAIL
set -euo pipefail

BASE="${1:?usage: verify-access-gate.sh <base-url> [token]}"
TOKEN="${2:-${POCKETSCORE_ACCESS_GATE_TOKEN:-}}"
OUT="${OUT_DIR:-docker-verification}"
VERIFY_USER="${POCKETSCORE_VERIFY_USER:-}"
VERIFY_PASSWORD="${POCKETSCORE_VERIFY_PASSWORD:-}"
mkdir -p "$OUT"
BASE="${BASE%/}"

COOKIE_JAR="$(mktemp)"
cleanup() { rm -f "$COOKIE_JAR" /tmp/gate-auth.json /tmp/gate-login.json; }
trap cleanup EXIT

echo "== 1. probes must be reachable without credentials =="
health_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/health" || echo 000)
ready_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/ready" || echo 000)
echo "/health -> $health_code ; /ready -> $ready_code"
if [ "$health_code" != "200" ]; then
  echo "::error::/health must return 200 without credentials (got $health_code)"
  exit 1
fi

echo "== 2. business endpoints must reject anonymous requests =="
anon_code=$(curl -s -o "$OUT/gate-anon.json" -w '%{http_code}' --max-time 10 "$BASE/api/v1/documents" || echo 000)
echo "GET /api/v1/documents (no credentials) -> $anon_code"
if [ "$anon_code" != "401" ]; then
  echo "::error::access gate is NOT enforcing: expected 401, got $anon_code"
  echo "         an unauthenticated staging API must not be reachable - deployment gate FAILED"
  exit 1
fi
grep -q 'ACCESS_GATE_REQUIRED' "$OUT/gate-anon.json" || {
  echo "::error::401 body is not the project error envelope"
  cat "$OUT/gate-anon.json"
  exit 1
}

echo "== 3. uploads must reject anonymous requests too =="
upload_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 \
  -F "file=@tests/fixtures/melody.wav" "$BASE/api/v1/audio/upload" || echo 000)
echo "POST /api/v1/audio/upload (no credentials) -> $upload_code"
if [ "$upload_code" != "401" ]; then
  echo "::error::upload endpoint is not behind the gate (got $upload_code)"
  exit 1
fi

if [ -z "$TOKEN" ]; then
  echo "::error::no access gate token supplied; cannot verify the allow path"
  exit 1
fi

# ---------------------------------------------------------------- gate only
echo "== 4. the gate credential alone must NOT authorise the API =="
# A shared credential is not an identity. If this returns 200, user
# authentication has been switched off and the gate became the only wall.
gate_only_code=$(curl -s -o /tmp/gate-auth.json -w '%{http_code}' --max-time 10 \
  -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/documents" || echo 000)
echo "GET /api/v1/documents (gate token, no session) -> $gate_only_code"
gate_only_body=$(head -c 400 /tmp/gate-auth.json 2>/dev/null || true)
if [ "$gate_only_code" = "200" ]; then
  echo "::error::the gate credential alone reached the API (200): per-user authentication is not enforced"
  exit 1
fi
if [ -n "$VERIFY_USER" ]; then
  if [ "$gate_only_code" != "401" ] || ! printf '%s' "$gate_only_body" | grep -q 'AUTH_REQUIRED'; then
    echo "::error::expected 401 AUTH_REQUIRED for gate-only access, got $gate_only_code"
    printf '%s\n' "$gate_only_body"
    exit 1
  fi
  echo "    gate-only correctly rejected with AUTH_REQUIRED"
fi

# ---------------------------------------------------------------- login
if [ -z "$VERIFY_USER" ] || [ -z "$VERIFY_PASSWORD" ]; then
  echo "== 5. login checks skipped (no POCKETSCORE_VERIFY_USER/PASSWORD) =="
  {
    echo "base: $BASE"
    echo "health_without_credentials: $health_code"
    echo "ready_without_credentials: $ready_code"
    echo "documents_anonymous: $anon_code"
    echo "upload_anonymous: $upload_code"
    echo "documents_gate_only: $gate_only_code"
    echo "verdict: gate enforced (user-authentication chain not exercised)"
  } | tee "$OUT/access-gate.txt"
  echo "ACCESS GATE OK: anonymous blocked, gate-only blocked"
  exit 0
fi

echo "== 5. invalid password must be rejected =="
bad_login_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"${VERIFY_USER}\",\"password\":\"definitely-wrong\"}" \
  "$BASE/api/v1/auth/login" || echo 000)
echo "POST /api/v1/auth/login (wrong password) -> $bad_login_code"
if [ "$bad_login_code" != "401" ]; then
  echo "::error::a wrong password was not rejected (got $bad_login_code)"
  exit 1
fi

echo "== 6. a real login must issue a session cookie =="
login_code=$(curl -s -o /tmp/gate-login.json -w '%{http_code}' --max-time 15 \
  -c "$COOKIE_JAR" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"${VERIFY_USER}\",\"password\":\"${VERIFY_PASSWORD}\"}" \
  "$BASE/api/v1/auth/login" || echo 000)
echo "POST /api/v1/auth/login -> $login_code"
if [ "$login_code" != "200" ]; then
  echo "::error::login failed (got $login_code) - the bootstrap account may be missing"
  # the body of a failed login never contains credentials; truncate anyway
  head -c 300 /tmp/gate-login.json || true
  exit 1
fi
SESSION_COOKIE=$(awk '$6 == "ps_session" {print $7}' "$COOKIE_JAR" | tail -n 1)
if [ -z "$SESSION_COOKIE" ]; then
  echo "::error::login succeeded but no ps_session cookie was set"
  exit 1
fi
echo "    ps_session cookie received (value not printed)"

echo "== 7. gate + session must reach the API =="
authed_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -H "Authorization: Bearer $TOKEN" -b "$COOKIE_JAR" "$BASE/api/v1/documents" || echo 000)
echo "GET /api/v1/documents (gate + session) -> $authed_code"
if [ "$authed_code" != "200" ]; then
  echo "::error::a valid session was rejected (got $authed_code)"
  exit 1
fi

echo "== 8. gate + session must reach the upload endpoint =="
signed_upload_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 \
  -H "Authorization: Bearer $TOKEN" -b "$COOKIE_JAR" \
  -F "file=@tests/fixtures/melody.wav" "$BASE/api/v1/audio/upload" || echo 000)
echo "POST /api/v1/audio/upload (gate + session) -> $signed_upload_code"
case "$signed_upload_code" in
  200|201) ;;
  *)
    echo "::error::upload with a valid session failed (got $signed_upload_code)"
    exit 1
    ;;
esac

echo "== 9. a wrong gate credential must still be rejected =="
bad_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -H "Authorization: Bearer wrong-token" -b "$COOKIE_JAR" "$BASE/api/v1/documents" || echo 000)
echo "GET /api/v1/documents (wrong gate token + session) -> $bad_code"
if [ "$bad_code" != "401" ]; then
  echo "::error::wrong gate credential was accepted (got $bad_code)"
  exit 1
fi

echo "== 10. logout must revoke the session server-side =="
logout_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -H "Authorization: Bearer $TOKEN" -b "$COOKIE_JAR" -X POST "$BASE/api/v1/auth/logout" || echo 000)
echo "POST /api/v1/auth/logout -> $logout_code"
if [ "$logout_code" != "204" ]; then
  echo "::error::logout did not return 204 (got $logout_code)"
  exit 1
fi
# Replay the captured cookie explicitly: a cleared jar alone would not prove the
# server revoked anything.
after_logout_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -H "Authorization: Bearer $TOKEN" -H "Cookie: ps_session=$SESSION_COOKIE" \
  "$BASE/api/v1/documents" || echo 000)
echo "GET /api/v1/documents (revoked session replayed) -> $after_logout_code"
if [ "$after_logout_code" != "401" ]; then
  echo "::error::a revoked session still works (got $after_logout_code)"
  exit 1
fi

{
  echo "base: $BASE"
  echo "health_without_credentials: $health_code"
  echo "ready_without_credentials: $ready_code"
  echo "documents_anonymous: $anon_code"
  echo "upload_anonymous: $upload_code"
  echo "documents_gate_only: $gate_only_code"
  echo "login_wrong_password: $bad_login_code"
  echo "login: $login_code"
  echo "documents_gate_plus_session: $authed_code"
  echo "upload_gate_plus_session: $signed_upload_code"
  echo "documents_wrong_gate_token: $bad_code"
  echo "logout: $logout_code"
  echo "documents_after_logout: $after_logout_code"
  echo "verdict: gate enforced and user authentication enforced"
} | tee "$OUT/access-gate.txt"

echo "ACCESS GATE OK: anonymous blocked, gate-only blocked, login required, logout revokes"
