#!/usr/bin/env python3
"""Unit tests for scripts/ci/r4322_summary.py (real subprocess execution)."""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parent.parent.parent  # scripts/ci/.. -> repo root
SUMMARY = REPO / "scripts/ci/r4322_summary.py"
PY = sys.executable

EXPECTED = ["g1-api-verification", "g2-static-assets", "g3-spa-routing",
            "g4-frontend-backend", "g5-access-gate", "g6-regression"]


def run(directory: pathlib.Path, *, env_extra: dict | None = None) -> tuple[int, dict | None]:
    env = {k: v for k, v in os.environ.items() if k not in ("GITHUB_SHA", "GITHUB_RUN_ID", "GITHUB_REF_NAME")}
    env["GITHUB_STEP_SUMMARY"] = str(directory / "summary.md")
    if env_extra:
        env.update(env_extra)
    done = subprocess.run([str(PY), str(SUMMARY), str(directory)],
                          capture_output=True, text=True, encoding="utf-8", env=env)
    p = directory / "r4322-test-summary.json"
    rec = json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
    return done.returncode, rec


def case(statuses: dict[str, str | None], *, env_extra: dict | None = None,
         files: dict[str, str] | None = None) -> tuple[int, dict | None]:
    with tempfile.TemporaryDirectory() as raw:
        d = pathlib.Path(raw)
        for name in EXPECTED:
            if statuses.get(name) is not None:
                (d / f"{name}.status").write_text(statuses[name] + "\n", encoding="utf-8")
        for fname, content in (files or {}).items():
            (d / fname).write_text(content, encoding="utf-8")
        return run(d, env_extra=env_extra)


results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))


# 1. all six pass
rc, rec = case({n: "pass" for n in EXPECTED}, env_extra={"GITHUB_SHA": "sha1", "GITHUB_RUN_ID": "1"})
check("1 all pass rc0", rc == 0 and rec["overall_status"] == "pass" and rec["passed_count"] == 6,
      f"rc={rc}")

# 2. one fail
rc, rec = case({**{n: "pass" for n in EXPECTED}, "g2-static-assets": "fail:http_404"})
check("2 one fail rc1", rc == 1 and rec["overall_status"] == "fail" and rec["failed_count"] == 1)

# 3. one skip -> must NOT pass
rc, rec = case({**{n: "pass" for n in EXPECTED}, "g3-spa-routing": "skip"})
check("3 one skip rc1 overall fail", rc == 1 and rec["overall_status"] == "fail" and rec["skipped_count"] == 1)

# 4. missing gate
rc, rec = case({n: "pass" for n in EXPECTED if n != "g4-frontend-backend"})
g = next(g for g in rec["gates"] if g["name"] == "g4-frontend-backend")
check("4 missing gate -> fail", rc == 1 and g["status"] == "missing" and g["kind"] == "fail")

# 5. duplicate gate: EXPECTED itself must be unique and gate_count == 6
#    (the summary hard-codes six unique names; assert that invariant)
import importlib.util
spec = importlib.util.spec_from_file_location("r4322", SUMMARY)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
check("5 EXPECTED unique & 6", len(m.EXPECTED) == 6 and len(set(m.EXPECTED)) == 6, str(m.EXPECTED))
rc, rec = case({n: "pass" for n in EXPECTED})
check("5 gate_count==6", rec["gate_count"] == 6 and len(rec["gates"]) == 6)

# 6. JSON format error: produced JSON must always parse; a corrupt pre-existing summary is overwritten
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text("pass\n", encoding="utf-8")
    (d / "r4322-test-summary.json").write_text("{corrupt json", encoding="utf-8")  # pre-existing garbage
    rc, rec = run(d)
check("6 output JSON valid & overwrites corrupt", rc == 0 and rec is not None and rec["overall_status"] == "pass")

# 7. illegal status value
rc, rec = case({**{n: "pass" for n in EXPECTED}, "g1-api-verification": "garbage_value"})
g = next(g for g in rec["gates"] if g["name"] == "g1-api-verification")
check("7 illegal status -> fail", rc == 1 and g["kind"] == "fail")

# 8. output file not writable (json path is a directory)
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text("pass\n", encoding="utf-8")
    (d / "r4322-test-summary.json").mkdir()
    done = subprocess.run([str(PY), str(SUMMARY), str(d)], capture_output=True, text=True, encoding="utf-8")
check("8 json write failure rc1", done.returncode == 1, f"rc={done.returncode}")

# 9. workflow run id missing -> recorded None, gates still gate
rc, rec = case({n: "pass" for n in EXPECTED}, env_extra={"GITHUB_SHA": "sha1"})
check("9 run_id missing -> None but rc0", rc == 0 and rec["workflow_run_id"] is None, str(rec["workflow_run_id"]))

# 10. commit sha mismatch -> fail
rc, rec = case({n: "pass" for n in EXPECTED},
               env_extra={"GITHUB_SHA": "expected-sha", "GITHUB_RUN_ID": "1"},
               files={"commit-sha.txt": "different-sha\n"})
check("10 commit sha mismatch rc1", rc == 1 and rec["commit_sha_mismatch"] is True
      and rec["overall_status"] == "fail")

width = max(len(n) for n, _, _ in results)
for name, ok, detail in results:
    print(f"[{'PASS' if ok else 'FAIL'}] {name:<44} {'' if ok else detail}")
print(f"\n{sum(1 for _, k, _ in results if k)}/{len(results)} checks passed")
sys.exit(0 if all(k for _, k, _ in results) else 1)