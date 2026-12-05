#!/usr/bin/env bash
# Fault-injection tests for scripts/ci/r42_model_package_probe.sh.
#
# Every case starts a real bash process under `bash -e` (the shell GitHub Actions
# uses for `run:` steps) and asserts on the exit code, the status file and the
# log. No string-matching of the script source: the implementation is executed.
#
# Groups:
#   A  pin handling (present, absent, duplicated, range, missing file)
#   B  pip check classification (clean, tensorflow-only, mixed, empty, missing)
#   C  environment verification (install, import, model file, missing venv)
#   D  status contract and the Fill-missing / Summary gate
#   E  strict-mode specifics (grep -c zero match, -u, pipefail, write failure)
#
# Usage: bash scripts/ci/test_r42_model_package_probe.sh

set -uo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PROBE="$HERE/r42_model_package_probe.sh"
SUMMARY="$HERE/r42_summary.py"
PYTHON_BIN="${PYTHON_BIN:-python3}"

PASSED=0
FAILED=0
FAILURES=""

ok()   { PASSED=$((PASSED + 1)); printf 'PASS  %s\n' "$1"; }
bad()  { FAILED=$((FAILED + 1)); FAILURES="$FAILURES
  - $1: $2"; printf 'FAIL  %s\n        %s\n' "$1" "$2"; }

assert_eq() {
  local name="$1" expected="$2" actual="$3"
  if [ "$expected" = "$actual" ]; then ok "$name"; else bad "$name" "expected '$expected', got '$actual'"; fi
}

assert_contains() {
  local name="$1" needle="$2" haystack="$3"
  if printf '%s' "$haystack" | grep -qF -- "$needle"; then ok "$name"; else bad "$name" "'$needle' not found"; fi
}

# A stub interpreter that records how it was called and replays the scenario.
write_stub() {
  local path="$1"
  cat > "$path" <<'STUB'
#!/usr/bin/env bash
args="$*"
env_label="production"
case "$0" in *development*) env_label="development" ;; esac
case "$args" in
  *"importlib.metadata import version"*)
    printf '%s\n' "${STUB_VERSION:-0.4.0}" ;;
  *"import basic_pitch"*)
    case "$env_label" in
      production) exit "${STUB_PROD_IMPORT_RC:-0}" ;;
      *) exit "${STUB_DEV_IMPORT_RC:-0}" ;;
    esac ;;
  *"ICASSP_2022_MODEL_PATH"*)
    printf '%s\n' "${STUB_MODEL_PATH:-/nonexistent/nmp.onnx}" ;;
  *"-m pip install"*)
    case "$env_label" in
      production) exit "${STUB_PROD_INSTALL_RC:-0}" ;;
      *) exit "${STUB_DEV_INSTALL_RC:-0}" ;;
    esac ;;
  *"-m pip check"*)
    if [ -n "${STUB_PIPCHECK_TEXT:-}" ]; then printf '%s\n' "${STUB_PIPCHECK_TEXT}"; fi
    exit "${STUB_PIPCHECK_RC:-0}" ;;
  *) exit 0 ;;
esac
STUB
  chmod +x "$path"
}

# make_case <name> <requirements content or "-" for missing file>
make_case() {
  local name="$1" content="$2"
  CASE=$(mktemp -d)
  CASE_EVIDENCE="$CASE/evidence"
  CASE_WORKSPACE="$CASE/workspace"
  mkdir -p "$CASE_EVIDENCE" "$CASE_WORKSPACE/backend"
  if [ "$content" != "-" ]; then printf '%s\n' "$content" > "$CASE_WORKSPACE/backend/requirements-model.txt"; fi
  printf 'onnx' > "$CASE_WORKSPACE/nmp.onnx"
  mkdir -p "$CASE_WORKSPACE/.venv-production/bin" "$CASE_WORKSPACE/.venv-development/bin"
  write_stub "$CASE_WORKSPACE/.venv-production/bin/python"
  write_stub "$CASE_WORKSPACE/.venv-development/bin/python"
}

clean_case() { rm -rf "$CASE"; }

# run_probe: executes the real script under bash -e and captures the result
run_probe() {
  PROBE_RC=0
  PROBE_OUT=$(bash -e "$PROBE" \
      --evidence "$CASE_EVIDENCE" \
      --workspace "$CASE_WORKSPACE" \
      --python-production "$CASE_WORKSPACE/.venv-production/bin/python" \
      --python-development "$CASE_WORKSPACE/.venv-development/bin/python" 2>&1) || PROBE_RC=$?
  PROBE_STATUS=$(cat "$CASE_EVIDENCE/model-package.status" 2>/dev/null || printf '<absent>')
  PROBE_LOG=$(cat "$CASE_EVIDENCE/model-package.log" 2>/dev/null || printf '<absent>')
}

PIN_FILE='basic-pitch==0.4.0'

printf '== group A: pin handling ==\n'
make_case A1 "$PIN_FILE"; STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "A1 exact pin passes" "0" "$PROBE_RC"
assert_eq "A1 status is pass" "pass" "$PROBE_STATUS"
assert_contains "A1 zero range matches did not abort" "range declarations: 0" "$PROBE_LOG"
clean_case

make_case A3 "fastapi==0.1"; STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "A3 missing pin fails" "1" "$PROBE_RC"
assert_eq "A3 reason" "fail:pin_not_exact" "$PROBE_STATUS"
clean_case

make_case A4 "$PIN_FILE
basic-pitch==0.4.0"; STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "A4 duplicate pin fails" "fail:pin_not_exact" "$PROBE_STATUS"
clean_case

make_case A5 "basic-pitch>=0.4"; STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "A5 range fails" "fail:pin_not_exact" "$PROBE_STATUS"
clean_case

make_case A6 "-"; STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "A6 missing requirement file fails" "fail:model_file_missing" "$PROBE_STATUS"
clean_case

printf '\n== group B: pip check classification ==\n'
b_case() {  # name, rc, text, expected status
  make_case "$1" "$PIN_FILE"
  STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" STUB_PIPCHECK_RC="$2" STUB_PIPCHECK_TEXT="$3" run_probe
  assert_eq "$1 status" "$4" "$PROBE_STATUS"
  clean_case
}
b_case B1_pipcheck_clean 0 "" "pass"
b_case B2_tensorflow_only 1 "basic-pitch 0.4.0 requires tensorflow, which is not installed." "pass"
b_case B3_tensorflow_plus_other 1 "basic-pitch 0.4.0 requires tensorflow, which is not installed.
librosa 0.10.2.post1 requires numba, which is not installed." "fail:pip_check_conflict"
b_case B4_other_only 1 "pydantic 2.14.4 requires typing-extensions, which is not installed." "fail:pip_check_conflict"
b_case B5_failure_without_output 1 "" "fail:pip_check_unclassified"

printf '\n== group C: environments ==\n'
c_case() {  # name, env assignments, expected status
  local name="$1" assignments="$2" expected="$3"
  make_case "$name" "$PIN_FILE"
  eval "STUB_MODEL_PATH=\"$CASE_WORKSPACE/nmp.onnx\" $assignments run_probe"
  assert_eq "$name status" "$expected" "$PROBE_STATUS"
  clean_case
}
c_case C1_both_ok "" "pass"
c_case C2_production_install_fails "STUB_PROD_INSTALL_RC=1" "fail:production_install_failed"
c_case C3_development_install_fails "STUB_DEV_INSTALL_RC=1" "fail:development_install_failed"
c_case C6_import_fails "STUB_PROD_IMPORT_RC=1" "fail:import_failed"
c_case C7_model_file_missing "STUB_MODEL_PATH=/nonexistent/nmp.onnx" "fail:model_file_missing"

# C4/C5: a virtualenv that does not exist
make_case C4_production_env_missing "$PIN_FILE"
rm -f "$CASE_WORKSPACE/.venv-production/bin/python"
STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "C4_production_env_missing status" "fail:not_executed" "$PROBE_STATUS"
clean_case

make_case C5_development_env_missing "$PIN_FILE"
rm -f "$CASE_WORKSPACE/.venv-development/bin/python"
STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "C5_development_env_missing status" "fail:not_executed" "$PROBE_STATUS"
clean_case

printf '\n== group D: status contract, Fill missing and Summary ==\n'
make_case D1 "$PIN_FILE"; STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "D1 normal completion writes pass" "pass" "$PROBE_STATUS"
clean_case

make_case D2 "$PIN_FILE"; STUB_PROD_INSTALL_RC=1 STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "D2 explicit failure writes fail:<reason>" "fail:production_install_failed" "$PROBE_STATUS"
clean_case

# D3: the probe dies before writing a status -> Fill-missing must cover it
make_case D3 "$PIN_FILE"
mkdir "$CASE_EVIDENCE/model-package.status" 2>/dev/null || true
STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "D4 unwritable status fails the step" "1" "$PROBE_RC"
assert_contains "D4 diagnostic is visible" "cannot write" "$PROBE_OUT"
rmdir "$CASE_EVIDENCE/model-package.status"
if [ -s "$CASE_EVIDENCE/model-package.status" ]; then bad "D3 status should be absent" "status file exists"; else ok "D3 no status written when unwritable"; fi
clean_case

# D3 continued: the Fill-missing loop from the workflow turns absence into failure
fill_loop() {
  local dir="$1"
  for name in environment production-lock-audit production-install production-pip-check \
              production-isolation development-lock-audit development-install \
              development-tools hash-negative-test audio-dependencies inference \
              backend-tests security-audit model-package; do
    if [ ! -s "$dir/$name.status" ]; then
      printf 'fail:not_executed\n' > "$dir/$name.status"
    fi
  done
}
D3_DIR=$(mktemp -d)
fill_loop "$D3_DIR"
assert_eq "D3 fill-missing writes fail:not_executed" "fail:not_executed" "$(cat "$D3_DIR/model-package.status")"
rm -rf "$D3_DIR"

# D5-D7 through the real summary program
summary_case() {  # name, model status ("" = absent), expected rc
  local name="$1" model="$2" expected="$3" dir rc=0
  dir=$(mktemp -d)
  for gate in environment production-lock-audit production-install production-pip-check \
              production-isolation development-lock-audit development-install \
              development-tools hash-negative-test audio-dependencies inference \
              backend-tests security-audit; do
    printf 'pass\n' > "$dir/$gate.status"
  done
  if [ -n "$model" ]; then printf '%s\n' "$model" > "$dir/model-package.status"; fi
  "$PYTHON_BIN" "$SUMMARY" "$dir" > /dev/null 2>&1 || rc=$?
  assert_eq "$name summary exit" "$expected" "$rc"
  rm -rf "$dir"
}
summary_case D5_status_missing "" 1
summary_case D6_status_fail "fail:import_failed" 1
summary_case D7_all_fourteen_pass "pass" 0

printf '\n== group E: strict mode ==\n'
# E1: a model file that is a directory makes grep exit 2, which must not be
# mistaken for "zero matches" and must not kill the script silently
make_case E1 "$PIN_FILE"
rm -f "$CASE_WORKSPACE/backend/requirements-model.txt"
mkdir "$CASE_WORKSPACE/backend/requirements-model.txt"
STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "E1 grep error is classified, not swallowed" "1" "$PROBE_RC"
case "$PROBE_STATUS" in
  fail:*) ok "E1 status is a failure" ;;
  *) bad "E1 status is a failure" "got '$PROBE_STATUS'" ;;
esac
clean_case

# E2: no status file may be missing on any failure path
make_case E2 "$PIN_FILE"; STUB_DEV_IMPORT_RC=1 STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
case "$PROBE_STATUS" in
  fail:*) ok "E2 every failure writes a status" ;;
  *) bad "E2 every failure writes a status" "got '$PROBE_STATUS'" ;;
esac
assert_contains "E2 error annotation emitted" "::error title=model-package::" "$PROBE_OUT"
clean_case

printf '\n== group F: ERR trap inheritance (set -E) ==\n'
# The shipped script must be the thing under test, so the fault is injected into a
# copy of it rather than into a hand-written stand-in: the body stays the real code.
inject_after() {  # $1 source, $2 anchor regex, $3 line to insert, $4 output
  awk -v pat="$2" -v ins="$3" '{ print; if (!done && $0 ~ pat) { print ins; done = 1 } }' "$1" > "$4"
}

run_variant() {  # $1 probe script
  PROBE_RC=0
  PROBE_OUT=$(bash -e "$1" \
      --evidence "$CASE_EVIDENCE" \
      --workspace "$CASE_WORKSPACE" \
      --python-production "$CASE_WORKSPACE/.venv-production/bin/python" \
      --python-development "$CASE_WORKSPACE/.venv-development/bin/python" 2>&1) || PROBE_RC=$?
  PROBE_STATUS=$(cat "$CASE_EVIDENCE/model-package.status" 2>/dev/null || printf '<absent>')
}

# F1: unexpected failure inside verify_environment(), with -E as shipped
make_case F1 "$PIN_FILE"
inject_after "$PROBE" 'local installed=""' '  false  # injected unexpected failure' "$CASE/probe-f1.sh"
run_variant "$CASE/probe-f1.sh"
assert_eq "F1 function-internal failure exits non-zero" "1" "$PROBE_RC"
case "$PROBE_STATUS" in
  fail:unexpected_[0-9]*) ok "F1 trap writes fail:unexpected_<line from inside a function>" ;;
  *) bad "F1 trap writes fail:unexpected_<line from inside a function>" "got '$PROBE_STATUS'" ;;
esac
assert_contains "F1 annotation is visible" "::error title=model-package::unexpected failure" "$PROBE_OUT"
clean_case

# F2: control - the same injection with -E removed must lose the status, which is
# the behaviour the fix exists to remove
make_case F2 "$PIN_FILE"
inject_after "$PROBE" 'local installed=""' '  false  # injected unexpected failure' "$CASE/probe-f2.sh"
sed -i 's/^set -Eeuo pipefail$/set -euo pipefail/' "$CASE/probe-f2.sh"
run_variant "$CASE/probe-f2.sh"
assert_eq "F2 control without -E still exits non-zero" "1" "$PROBE_RC"
assert_eq "F2 control without -E writes no status" "<absent>" "$PROBE_STATUS"
clean_case

# F3: unexpected failure at top level (was already covered by the trap)
make_case F3 "$PIN_FILE"
inject_after "$PROBE" 'per-environment work' 'false  # injected top-level failure' "$CASE/probe-f3.sh"
run_variant "$CASE/probe-f3.sh"
assert_eq "F3 top-level failure exits non-zero" "1" "$PROBE_RC"
case "$PROBE_STATUS" in
  fail:unexpected_[0-9]*) ok "F3 top-level trap writes fail:unexpected_<line>" ;;
  *) bad "F3 top-level trap writes fail:unexpected_<line>" "got '$PROBE_STATUS'" ;;
esac
clean_case

# F4: fail() must not be re-entered by the trap or write twice
make_case F4 "fastapi==0.1"
STUB_MODEL_PATH="$CASE_WORKSPACE/nmp.onnx" run_probe
assert_eq "F4 fail() keeps its own classification" "fail:pin_not_exact" "$PROBE_STATUS"
assert_eq "F4 fail() writes exactly one line" "1" "$(printf '%s\n' "$PROBE_STATUS" | wc -l | tr -d ' ')"
clean_case

printf '\n== result ==\n'
printf 'passed: %s\nfailed: %s\n' "$PASSED" "$FAILED"
if [ "$FAILED" -ne 0 ]; then
  printf 'failures:%s\n' "$FAILURES"
  exit 1
fi
printf 'all model-package probe tests passed\n'
exit 0
