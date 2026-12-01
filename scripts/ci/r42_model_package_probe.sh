#!/usr/bin/env bash
# R.4.2 model package probe: pin check, install, verify and post-install
# dependency check for basic-pitch in the production and development
# environments.
#
# This script is strict-mode clean by construction: it runs under
# `set -euo pipefail` because that is what GitHub Actions uses for `run:` steps
# (`bash -e`), and the previous inline version died on `grep -c` returning 1 for
# zero matches. Every command whose failure is expected is captured explicitly;
# anything else is caught by the ERR trap, which still writes a failing status so
# the gate never sees a silent abort.
#
# The status contract (consumed by scripts/ci/r42_summary.py):
#   pass                        -> every check in both environments passed
#   fail:<reason>               -> a named check failed
#   fail:not_executed           -> an environment was missing
#   fail:unexpected_<line>      -> unreachable-by-design abort, still recorded
#
# Usage:
#   r42_model_package_probe.sh --evidence DIR --workspace DIR
#       [--python-production PATH] [--python-development PATH]

set -Eeuo pipefail

PIN="basic-pitch==0.4.0"
EVIDENCE=""
WORKSPACE=""
PY_PRODUCTION=""
PY_DEVELOPMENT=""
PYDASH=""

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --evidence) EVIDENCE="${2:-}"; shift 2 ;;
    --workspace) WORKSPACE="${2:-}"; shift 2 ;;
    --python-production) PY_PRODUCTION="${2:-}"; shift 2 ;;
    --python-development) PY_DEVELOPMENT="${2:-}"; shift 2 ;;
    -h|--help) usage ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; exit 2 ;;
  esac
done

if [ -z "$EVIDENCE" ] || [ -z "$WORKSPACE" ]; then
  printf 'both --evidence and --workspace are required\n' >&2
  exit 2
fi

DIR="$EVIDENCE"
LOG="$DIR/model-package.log"
STATUS="$DIR/model-package.status"
MODEL_FILE="$WORKSPACE/backend/requirements-model.txt"

# The status file is the contract with the gate; if the directory cannot hold it
# there is nothing to report, so fail loudly here rather than write a false story.
mkdir -p "$DIR" || { printf '::error::cannot create evidence directory %s\n' "$DIR"; exit 1; }
: > "$LOG" || { printf '::error::cannot create %s\n' "$LOG"; exit 1; }

note() { printf '%s\n' "$*" >> "$LOG" 2>/dev/null || true; }

# fail <reason> <message>: the only way this script reports a negative outcome.
fail() {
  local reason="$1"; shift
  local message="$*"
  note "FAILED [$reason] $message"
  if ! printf 'fail:%s\n' "$reason" > "$STATUS" 2>/dev/null; then
    printf '::error title=model-package::cannot write %s\n' "$STATUS"
    printf 'model-package: FAILED %s (status file unwritable)\n' "$reason"
    exit 1
  fi
  printf '::error title=model-package::%s\n' "$message"
  printf 'model-package: FAILED %s\n' "$reason"
  exit 1
}

# Anything that escapes the explicit handling above still gets a status, so a
# crash can never leave the gate without evidence.
on_unexpected() {
  local rc="$1" line="$2"
  set +e
  note "UNEXPECTED failure: exit $rc at line $line"
  printf 'fail:unexpected_%s\n' "$line" > "$STATUS" 2>/dev/null
  printf '::error title=model-package::unexpected failure (exit %s at line %s)\n' "$rc" "$line"
  exit "$rc"
}
trap 'on_unexpected $? $LINENO' ERR

# grep -c returns 1 when there are zero matches, which is a normal answer here and
# a fatal error under -e if left bare. Distinguish "no match" from "real error".
count_matches() {
  local pattern="$1" file="$2" out rc
  out=$(grep -cE "$pattern" "$file" 2>>"$LOG")
  rc=$?
  case "$rc" in
    0) : ;;
    1) out="0" ;;
    *) return 2 ;;
  esac
  printf '%s\n' "$out"
  return 0
}

require_readable() {
  local path="$1" reason="$2" what="$3"
  [ -e "$path" ] || fail "$reason" "$what does not exist: $path"
  [ -r "$path" ] || fail "${reason}_unreadable" "$what is not readable: $path"
}

# ---------------------------------------------------------------- pin check ---
require_readable "$MODEL_FILE" model_file_missing "requirements-model.txt"

PIN_COUNT=$(count_matches '^[[:space:]]*basic-pitch[[:space:]]*==' "$MODEL_FILE") \
  || fail pin_check_error "cannot count basic-pitch pins in $MODEL_FILE"
RANGE_COUNT=$(count_matches '^[[:space:]]*basic-pitch[[:space:]]*(>=|<=|>|<|~=|!=)' "$MODEL_FILE") \
  || fail pin_check_error "cannot count basic-pitch ranges in $MODEL_FILE"

PIN_LINES=""
PIN_TEXT=""
if [ "$PIN_COUNT" = "1" ]; then
  if PIN_LINES=$(grep -E '^[[:space:]]*basic-pitch[[:space:]]*==' "$MODEL_FILE" 2>>"$LOG"); then
    PIN_TEXT=$(printf '%s' "$PIN_LINES" | tr -d '[:space:]')
  else
    fail pin_check_error "cannot read the basic-pitch pin from $MODEL_FILE"
  fi
fi

{
  printf '== requirement file ==\n'
  grep -nE '^[[:space:]]*basic-pitch' "$MODEL_FILE" || true
  printf 'exact pins        : %s (expected 1)\n' "$PIN_COUNT"
  printf 'pin text          : %s\n' "${PIN_TEXT:-<none>}"
  printf 'range declarations: %s (expected 0)\n' "$RANGE_COUNT"
} >> "$LOG" 2>&1 || true

if [ "$PIN_COUNT" != "1" ]; then
  fail pin_not_exact "requirements-model.txt must declare exactly one '$PIN', found $PIN_COUNT"
fi
if [ "$RANGE_COUNT" != "0" ]; then
  fail pin_not_exact "requirements-model.txt still carries $RANGE_COUNT range declaration(s)"
fi
if [ "$PIN_TEXT" != "$PIN" ]; then
  fail pin_not_exact "requirements-model.txt declares '$PIN_TEXT', expected '$PIN'"
fi

# ------------------------------------------------------- per-environment work ---
verify_environment() {
  local label="$1" python="$2"
  local installed="" model_path="" pc_log="" pc_rc=0 offenders=""

  if [ -z "$python" ] || [ ! -x "$python" ]; then
    fail not_executed "$label interpreter is missing, the model package was not installed"
  fi

  # install
  {
    printf '== %s: install the model package (--no-deps, no hashes, as the image does) ==\n' "$label"
    "$python" -m pip install --no-deps --no-cache-dir -r "$MODEL_FILE"
  } >> "$LOG" 2>&1 || fail "${label}_install_failed" "$label could not install basic-pitch"

  # version
  installed=$("$python" -c "from importlib.metadata import version; print(version('basic-pitch'))" 2>>"$LOG") \
    || fail version_unknown "$label cannot report the basic-pitch version"
  note "$label installed version: $installed"
  [ "$installed" = "0.4.0" ] \
    || fail version_mismatch "$label installed basic-pitch $installed, expected 0.4.0"

  # import
  "$python" -c "import basic_pitch, basic_pitch.inference" >> "$LOG" 2>&1 \
    || fail import_failed "$label cannot import basic_pitch and basic_pitch.inference"

  # bundled model
  model_path=$("$python" -c "from basic_pitch import ICASSP_2022_MODEL_PATH as p; print(p)" 2>>"$LOG") \
    || fail model_file_missing "$label cannot resolve the bundled model path"
  case "$model_path" in
    *nmp.onnx) ;;
    *) fail model_file_missing "$label model path is not nmp.onnx: $model_path" ;;
  esac
  [ -s "$model_path" ] || fail model_file_missing "$label nmp.onnx is missing or empty: $model_path"
  note "$label model file: $model_path ($(wc -c < "$model_path") bytes)"

  # post-install dependency check; the exit code is captured, never left to -e
  pc_log="$DIR/pip-check-model-$label.log"
  pc_rc=0
  "$python" -m pip check > "$pc_log" 2>&1 || pc_rc=$?
  {
    printf '== %s: pip check after the model install (exit %s) ==\n' "$label" "$pc_rc"
    cat "$pc_log"
  } >> "$LOG" 2>&1 || true

  if [ "$pc_rc" -eq 0 ]; then
    note "$label: pip check clean"
    return 0
  fi

  # Only basic-pitch's TensorFlow declaration is approved. Everything else, and
  # any output that does not look exactly like that line, fails the gate.
  offenders=$(grep -vE '^[[:space:]]*$' "$pc_log" 2>/dev/null \
              | grep -vE '^basic-pitch [^ ]+ requires [Tt]ensorflow([, ]|$)' || true)
  if [ -n "$offenders" ]; then
    {
      printf '%s: unexpected dependency problems:\n' "$label"
      printf '%s\n' "$offenders"
    } >> "$LOG" 2>&1 || true
    fail pip_check_conflict "$label pip check reported problems other than the tensorflow exception"
  fi
  grep -qE '^basic-pitch [^ ]+ requires [Tt]ensorflow' "$pc_log" \
    || fail pip_check_unclassified "$label pip check failed without the approved tensorflow exception"
  note "$label: approved exception only (basic-pitch -> tensorflow)"
  return 0
}

if [ -z "$PY_PRODUCTION" ]; then
  PY_PRODUCTION="$WORKSPACE/.venv-production/bin/python"
fi
if [ -z "$PY_DEVELOPMENT" ]; then
  PY_DEVELOPMENT="$WORKSPACE/.venv-development/bin/python"
fi

verify_environment production "$PY_PRODUCTION"
verify_environment development "$PY_DEVELOPMENT"

# ------------------------------------------------------------- success path ---
printf 'pass\n' > "$STATUS" || fail status_write_failed "cannot write $STATUS"
printf '{"version":"0.4.0","requirement":"%s","environments":["production","development"]}\n' \
  "$PIN" > "$DIR/model-package.json" 2>/dev/null || true
note "model-package: both environments installed, imported and pip check accepted"
tail -n 30 "$LOG" 2>/dev/null || true
printf 'model-package: PASS\n'
exit 0
