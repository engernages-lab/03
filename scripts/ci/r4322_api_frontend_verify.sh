#!/usr/bin/env bash
# R.4.3.2.2 - API & frontend SPA integration verification.
#
# Runs against an ALREADY-RUNNING container exposed at $BASE_URL, using a temporary
# access-gate bearer token passed in as $TOKEN (never written to log or artefact;
# the caller registers it with ::add-mask::). Six independent gates each write a
# status file and a log file under $EVIDENCE.
#
# Gate status vocabulary: pass | fail:<reason> (never "skipped" for core gates).
#
# Inputs (environment):
#   BASE_URL   - e.g. http://127.0.0.1:18080
#   TOKEN      - access gate bearer token (temp)
#   EVIDENCE   - evidence directory
set -Eeuo pipefail

BASE_URL="${BASE_URL:?BASE_URL required}"
EVIDENCE="${EVIDENCE:?EVIDENCE required}"
TOKEN="${TOKEN:-}"
CONTAINER="${CONTAINER:-}"
VERIFY_USER="${POCKETSCORE_VERIFY_USER:-}"
VERIFY_PASSWORD="${POCKETSCORE_VERIFY_PASSWORD:-}"

mkdir -p "$EVIDENCE"
AUTH=(-H "Authorization: Bearer ${TOKEN}")

# ---------------------------------------------------------------------------
# Per-user sign-in (R.4.3 B1). The gate credential only opens the door; every
# /api/v1 call additionally needs a user session, so G1/G4/G5 must run with both.
# When no verifier account is supplied the gates keep their old behaviour and
# simply report some_origin failures higher up - but CI always supplies one.
# ---------------------------------------------------------------------------
COOKIE_JAR="$(mktemp)"
trap 'rm -f "$COOKIE_JAR"' EXIT
if [ -n "$VERIFY_USER" ] && [ -n "$VERIFY_PASSWORD" ]; then
  login_code=$(curl -s -o /tmp/r4322_login.json -w '%{http_code}' --max-time 30 \
    -c "$COOKIE_JAR" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H 'Content-Type: application/json' \
    -d "{\"username\":\"${VERIFY_USER}\",\"password\":\"${VERIFY_PASSWORD}\"}" \
    "http://${BASE_URL}/api/v1/auth/login" 2>/dev/null) || login_code="000"
  login_code=$(printf '%s' "$login_code" | head -n 1)
  if [ "$login_code" != "200" ]; then
    echo "G1 FAIL: user login failed (HTTP ${login_code}) - the container must run with" >&2
    echo "         POCKETSCORE_BOOTSTRAP_USER/PASSWORD so a verification account exists" >&2
  fi
  SESSION_COOKIE=$(awk '$6 == "ps_session" {print $7}' "$COOKIE_JAR" | tail -n 1)
  if [ -n "$SESSION_COOKIE" ]; then
    AUTH+=(-H "Cookie: ps_session=${SESSION_COOKIE}")
    export PSC_SESSION_COOKIE="$SESSION_COOKIE"
    echo "authenticated: ps_session acquired (value not printed)"
  fi
else
  echo "WARNING: POCKETSCORE_VERIFY_USER/PASSWORD not set; user-authenticated gates will fail" >&2
fi

# --- helpers -----------------------------------------------------------------
# req <out-body-file> <path> [curl extra args...]
# echoes the HTTP status code on stdout; writes body to <out-body-file>.
req() {
  local body="$1"; shift
  local code
  code=$(curl -sS -o "$body" -w '%{http_code}' "$@" 2>/dev/null) || code="000"
  code=$(printf '%s' "$code" | head -n 1)
  [ -n "$code" ] || code="000"
  printf '%s' "$code"
}

# ctype <path> [curl args...] -> Content-Type
ctype() {
  local p="$1"; shift
  curl -sS -o /dev/null -w '%{content_type}' "$@" "http://${BASE_URL}${p}" 2>/dev/null || true
}

# gate_fail <gate> <reason> -> write status + log, mark failure
gate() { # $1=name $2=pass|fail $3=reason
  local name="$1" verdict="$2" reason="${3:-}"
  if [ "$verdict" = "pass" ]; then
    echo "pass" > "$EVIDENCE/$name.status"
  else
    echo "fail:$reason" > "$EVIDENCE/$name.status"
  fi
}

# ---------------------------------------------------------------------------
# G1: API endpoint verification
# ---------------------------------------------------------------------------
run_g1() {
  local log="$EVIDENCE/api-verification.log" rc=0
  : > "$log"
  {
    # /health (exempt, no token)
    local hc; hc=$(req /tmp/g1_health.json "http://${BASE_URL}/health")
    echo "/health -> $hc $(ctype /health)"
    [ "$hc" = "200" ] || { echo "G1 FAIL: /health $hc"; rc=1; }

    # /ready (exempt) ready=true
    local rd; rd=$(req /tmp/g1_ready.json "http://${BASE_URL}/ready")
    echo "/ready -> $rd"
    [ "$rd" = "200" ] || { echo "G1 FAIL: /ready $rd"; rc=1; }
    python3 -c "import json; d=json.load(open('/tmp/g1_ready.json')); assert d.get('ready') is True" || { echo "G1 FAIL: /ready body ready!=true"; rc=1; }

    # OpenAPI (gated) - token required
    local oc; oc=$(req /tmp/g1_openapi.json "${AUTH[@]}" "http://${BASE_URL}/openapi.json")
    echo "/openapi.json (token) -> $oc $(ctype /openapi.json "${AUTH[@]}")"
    [ "$oc" = "200" ] || { echo "G1 FAIL: openapi $oc"; rc=1; }
    python3 -c "import json; json.load(open('/tmp/g1_openapi.json'))" || { echo "G1 FAIL: openapi not valid json"; rc=1; }

    # read-only API (gated)
    local ac; ac=$(req /tmp/g1_api.json "${AUTH[@]}" "http://${BASE_URL}/api/v1/keyboard-layouts")
    echo "/api/v1/keyboard-layouts (token) -> $ac $(ctype /api/v1/keyboard-layouts "${AUTH[@]}")"
    [ "$ac" = "200" ] || { echo "G1 FAIL: keyboard-layouts $ac"; rc=1; }
    python3 -c "import json; json.load(open('/tmp/g1_api.json'))" || { echo "G1 FAIL: keyboard-layouts not valid json"; rc=1; }

    # nonexistent API route must NOT be SPA HTML
    local nx nxct
    nx=$(req /tmp/g1_nx.json "${AUTH[@]}" "http://${BASE_URL}/api/v1/nonexistent-r4322")
    nxct=$(ctype /api/v1/nonexistent-r4322 "${AUTH[@]}")
    echo "/api/v1/nonexistent-r4322 (token) -> $nx $nxct"
    if [ "$nx" != "404" ]; then { echo "G1 FAIL: nonexistent api $nx (want 404)"; rc=1; }; fi
    if echo "$nxct" | grep -qi "text/html"; then { echo "G1 FAIL: nonexistent api served HTML"; rc=1; }; fi
    python3 -c "import json; json.load(open('/tmp/g1_nx.json'))" || { echo "G1 FAIL: API 404 body not json"; rc=1; }
  } >> "$log" 2>&1 || rc=1
  if [ "$rc" -eq 0 ]; then gate g1-api-verification pass; else gate g1-api-verification fail "see api-verification.log"; fi
  cp "$log" "$EVIDENCE/api-verification.log"
  return "$rc"
}

# ---------------------------------------------------------------------------
# G2: static asset verification
# ---------------------------------------------------------------------------
run_g2() {
  local log="$EVIDENCE/static-assets.log" rc=0
  : > "$log"
  {
    # / -> HTML
    local idx; idx=$(req /tmp/g2_index.html "${AUTH[@]}" "http://${BASE_URL}/")
    local idxct; idxct=$(ctype / "${AUTH[@]}")
    echo "/ -> $idx $idxct"
    [ "$idx" = "200" ] || { echo "G2 FAIL: / $idx"; rc=1; }

    # extract a real JS asset from index.html (do not hardcode a guessed filename)
    local js; js=$(grep -oE 'src="[^"]+\.js"' /tmp/g2_index.html | head -1 | sed 's/src="//;s/"//')
    if [ -z "$js" ]; then { echo "G2 FAIL: no JS src in index.html"; rc=1; }
    else
      local jsc jsct jsbody
      jsc=$(req /tmp/g2_js "${AUTH[@]}" "http://${BASE_URL}${js}")
      jsct=$(ctype "$js" "${AUTH[@]}")
      jsbody=$(wc -c < /tmp/g2_js)
      echo "js=$js -> $jsc $jsct body=${jsbody}B"
      [ "$jsc" = "200" ] || { echo "G2 FAIL: js $jsc"; rc=1; }
      [ "$jsbody" -gt 0 ] || { echo "G2 FAIL: js empty"; rc=1; }
      echo "$jsct" | grep -qiE "javascript|text/javascript|module" || { echo "G2 FAIL: js content-type $jsct"; rc=1; }
      # js must NOT be the SPA index.html fallback
      head -c 200 /tmp/g2_js | grep -qi '<!doctype html>' && { echo "G2 FAIL: js is actually HTML"; rc=1; }
    fi

    # CSS if referenced
    local css; css=$(grep -oE 'href="[^"]+\.css"' /tmp/g2_index.html | head -1 | sed 's/href="//;s/"//')
    if [ -n "$css" ]; then
      local csc cssct
      csc=$(req /tmp/g2_css "${AUTH[@]}" "http://${BASE_URL}${css}")
      cssct=$(ctype "$css" "${AUTH[@]}")
      echo "css=$css -> $csc $cssct"
      [ "$csc" = "200" ] || { echo "G2 FAIL: css $csc"; rc=1; }
      echo "$cssct" | grep -qi "text/css" || { echo "G2 FAIL: css content-type $cssct"; rc=1; }
    else
      echo "css: none referenced (ok)"
    fi
  } >> "$log" 2>&1 || rc=1
  if [ "$rc" -eq 0 ]; then gate g2-static-assets pass; else gate g2-static-assets fail "see static-assets.log"; fi
  return "$rc"
}

# ---------------------------------------------------------------------------
# G3: SPA routing & deep link
# ---------------------------------------------------------------------------
run_g3() {
  local log="$EVIDENCE/spa-routing.log" rc=0
  : > "$log"
  {
    for route in "/dashboard" "/settings" "/dashboard?x=1&tab=list"; do
      local rc3 ct
      rc3=$(req /tmp/g3.html "${AUTH[@]}" "http://${BASE_URL}${route}")
      ct=$(ctype "$route" "${AUTH[@]}")
      echo "$route -> $rc3 $ct"
      [ "$rc3" = "200" ] || { echo "G3 FAIL: $route -> $rc3"; rc=1; }
      echo "$ct" | grep -qi "text/html" || { echo "G3 FAIL: $route content-type $ct"; rc=1; }
      # must be SPA HTML entry, not API JSON: look for the HTML document markers
      # (doctype or <html> tag) in the head of the response. -E makes | mean OR
      # (BRE treats it as a literal).
      head -c 300 /tmp/g3.html | grep -Eqi '<!doctype html>|<html' || { echo "G3 FAIL: $route not HTML entry"; rc=1; }
    done
  } >> "$log" 2>&1 || rc=1
  if [ "$rc" -eq 0 ]; then gate g3-spa-routing pass; else gate g3-spa-routing fail "see spa-routing.log"; fi
  return "$rc"
}

# ---------------------------------------------------------------------------
# G4: frontend-to-backend integration
# ---------------------------------------------------------------------------
run_g4() {
  local log="$EVIDENCE/frontend-backend.log" rc=0
  : > "$log"
  {
    # 1. index.html must not hardcode a foreign origin (localhost) for API
    if grep -qE "localhost:[0-9]+|127\.0\.0\.1:[0-9]+" /tmp/g2_index.html; then
      echo "G4 FAIL: index.html hardcodes a localhost origin"
      rc=1
    else
      echo "index.html: no localhost origin hardcode (same-origin API)"
    fi

    # 2. REAL browser: frontend JS must fire /api/v1/ requests (Playwright),
    #    not a curl script talking to two endpoints. Needs frontend deps +
    #    chromium (see the workflow's setup step which sets PLAYWRIGHT_ENABLED=1).
    if [ -n "${PLAYWRIGHT_ENABLED:-}" ]; then
      # playwright.config.ts lives at the repo root and imports @playwright/test,
      # which npm installs under frontend/node_modules. Set NODE_PATH so the root
      # config resolves the package; the binary is invoked via npx --prefix (the
      # working dir stays at the repo root so --config finds playwright.config.ts).
      export NODE_PATH="$(pwd)/frontend/node_modules${NODE_PATH:+:$NODE_PATH}"
      if node -e 'require.resolve("@playwright/test")' 2>/dev/null; then
        echo "G4: @playwright/test resolved via NODE_PATH"
        PSC_BASE_URL="http://${BASE_URL}" POCKETSCORE_ACCESS_GATE_TOKEN="$TOKEN" \
          POCKETSCORE_SESSION_COOKIE="${PSC_SESSION_COOKIE:-}" \
          POCKETSCORE_VERIFY_USER="${VERIFY_USER}" \
          POCKETSCORE_VERIFY_PASSWORD="${VERIFY_PASSWORD}" \
          npx --prefix frontend playwright test r4322-frontend-backend --config playwright.config.ts --reporter=list \
          || { echo "G4 FAIL: playwright frontend-backend test failed"; rc=1; }
      else
        echo "G4 FAIL: @playwright/test not resolvable via NODE_PATH=$(pwd)/frontend/node_modules"
        rc=1
      fi
    else
      # Local fallback only (no browser installed): prove SPA + API share one
      # origin reachability. This is NOT the browser proof required on CI.
      echo "G4: playwright disabled - origin-reachability fallback (NOT browser proof)"
      local be hbe
      be=$(req /tmp/g4_page.html "${AUTH[@]}" "http://${BASE_URL}/dashboard")
      hbe=$(req /tmp/g4_api.json "${AUTH[@]}" "http://${BASE_URL}/api/v1/health")
      echo "SPA /dashboard -> $be ; API /api/v1/health -> $hbe"
      [ "$be" = "200" ] || { echo "G4 FAIL: SPA not reachable $be"; rc=1; }
      [ "$hbe" = "200" ] || { echo "G4 FAIL: API not reachable $hbe"; rc=1; }
    fi
  } >> "$log" 2>&1 || rc=1
  if [ "$rc" -eq 0 ]; then gate g4-frontend-backend pass; else gate g4-frontend-backend fail "see frontend-backend.log"; fi
  return "$rc"
}

# ---------------------------------------------------------------------------
# G5: access gate & resource protection
# ---------------------------------------------------------------------------
run_g5() {
  local log="$EVIDENCE/access-gate.log" rc=0
  : > "$log"
  {
    # no token -> 401 on / , /assets, api
    local a b c
    a=$(req /tmp/g5_a "http://${BASE_URL}/")
    echo "no-token / -> $a"
    [ "$a" = "401" ] || { echo "G5 FAIL: no-token / -> $a (want 401)"; rc=1; }

    # find a real asset path to probe (fallback if g2 not run yet)
    local js; js=$(grep -oE 'src="[^"]+\.js"' /tmp/g2_index.html 2>/dev/null | head -1 | sed 's/src="//;s/"//' || true)
    if [ -n "$js" ]; then
      b=$(req /tmp/g5_b "http://${BASE_URL}${js}")
      echo "no-token $js -> $b"
      [ "$b" = "401" ] || { echo "G5 FAIL: no-token asset -> $b (want 401)"; rc=1; }
    fi

    # valid token -> 200 on /
    c=$(req /tmp/g5_c "${AUTH[@]}" "http://${BASE_URL}/")
    echo "valid-token / -> $c"
    [ "$c" = "200" ] || { echo "G5 FAIL: valid-token / -> $c"; rc=1; }

    # invalid token -> 401
    local d; d=$(req /tmp/g5_d -H "Authorization: Bearer deadbeef-invalid" "http://${BASE_URL}/")
    echo "invalid-token / -> $d"
    [ "$d" = "401" ] || { echo "G5 FAIL: invalid-token / -> $d (want 401)"; rc=1; }

    # /health exempt -> 200 no token
    local e; e=$(req /tmp/g5_e "http://${BASE_URL}/health")
    echo "no-token /health -> $e"
    [ "$e" = "200" ] || { echo "G5 FAIL: /health -> $e"; rc=1; }
  } >> "$log" 2>&1 || rc=1
  if [ "$rc" -eq 0 ]; then gate g5-access-gate pass; else gate g5-access-gate fail "see access-gate.log"; fi
  return "$rc"
}

# ---------------------------------------------------------------------------
# G6: regression (light) - container state, user, health
# ---------------------------------------------------------------------------
run_g6() {
  local log="$EVIDENCE/regression.log" rc=0
  : > "$log"
  {
    local hc rd
    hc=$(req /tmp/g6_h "http://${BASE_URL}/health")
    rd=$(req /tmp/g6_r "http://${BASE_URL}/ready")
    echo "/health -> $hc ; /ready -> $rd"
    [ "$hc" = "200" ] || { echo "G6 FAIL: /health $hc"; rc=1; }
    [ "$rd" = "200" ] || { echo "G6 FAIL: /ready $rd"; rc=1; }

    if [ -n "$CONTAINER" ]; then
      local running uid gid health
      running=$(docker inspect "$CONTAINER" --format '{{.State.Running}}' 2>/dev/null || echo "false")
      uid=$(docker inspect "$CONTAINER" --format '{{.Config.User}}' 2>/dev/null || echo "?")
      health=$(docker inspect "$CONTAINER" --format '{{.State.Health.Status}}' 2>/dev/null || echo "missing")
      echo "container running=$running user=$uid health=$health"
      [ "$running" = "true" ] || { echo "G6 FAIL: not running"; rc=1; }
      [ "$uid" = "10001:10001" ] || { echo "G6 FAIL: user $uid"; rc=1; }
      [ "$health" = "healthy" ] || { echo "G6 FAIL: health $health"; rc=1; }
    else
      # without a container, G6 verifies API liveness only (documented light regression)
      echo "G6: container handle not supplied; API liveness only"
    fi
  } >> "$log" 2>&1 || rc=1
  if [ "$rc" -eq 0 ]; then gate g6-regression pass; else gate g6-regression fail "see regression.log"; fi
  return "$rc"
}

# --- run all gates; never let one gate's failure stop the others --------------
overall=0
for g in run_g1 run_g2 run_g3 run_g4 run_g5 run_g6; do
  if ! "$g"; then overall=1; fi
done

# summary written by r4322_summary.py (workflow step); this script only leaves
# six status files + logs. Exit non-zero if any gate failed.
exit "$overall"