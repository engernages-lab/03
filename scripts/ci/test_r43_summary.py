#!/usr/bin/env python3
"""Unit tests for scripts/ci/r43_summary.py.

Each case builds a temp evidence dir, writes status files, runs the REAL summary
script as a subprocess, and asserts on its exit code and the produced JSON. No
mocking of the summary logic itself.
"""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile

REPO = pathlib.Path(r"D:\pocketscore-r43")
SUMMARY = REPO / "scripts/ci/r43_summary.py"
PY = pathlib.Path(r"D:\AI扒谱工具\backend\.venv\Scripts\python.exe")

EXPECTED = ["dockerfile-audit", "build", "image-metadata", "runtime-checks"]

PASS = "pass"
FAIL = "fail:exit_1"
SKIP = "skip"
NOT_EXEC = "fail:not_executed"


def run(dir_path: pathlib.Path, *, summary_env: str | None = None) -> tuple[int, dict]:
    env = dict(os.environ)
    env["GITHUB_STEP_SUMMARY"] = summary_env if summary_env else str(dir_path / "summary.md")
    env["GITHUB_WORKFLOW"] = "test"
    env["GITHUB_RUN_ID"] = "0"
    done = subprocess.run([str(PY), str(SUMMARY), str(dir_path)],
                          capture_output=True, text=True, encoding="utf-8", env=env)
    summary_json = dir_path / "r43-test-summary.json"
    record = json.loads(summary_json.read_text(encoding="utf-8")) if summary_json.exists() else None
    return done.returncode, record


def case(statuses: dict[str, str | None]) -> tuple[int, dict]:
    with tempfile.TemporaryDirectory() as raw:
        d = pathlib.Path(raw)
        for name in EXPECTED:
            value = statuses.get(name)
            if value is not None:
                (d / f"{name}.status").write_text(value + "\n", encoding="utf-8")
        return run(d)


results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))


# A. all pass
rc, rec = case({n: PASS for n in EXPECTED})
check("A all pass -> rc 0", rc == 0, f"rc={rc}")
check("A overall pass + counts", rec["overall_status"] == "pass" and rec["passed_count"] == 4, str(rec["passed_count"]))

# B. one fail
rc, rec = case({**{n: PASS for n in EXPECTED}, "build": FAIL})
check("B one fail -> rc 1 + overall fail", rc == 1 and rec["overall_status"] == "fail" and rec["failed_count"] == 1)

# C. one skip
rc, rec = case({**{n: PASS for n in EXPECTED}, "image-metadata": SKIP})
check("C one skip -> rc 1 + skipped_count 1", rc == 1 and rec["skipped_count"] == 1)

# D. one not_executed
rc, rec = case({**{n: PASS for n in EXPECTED}, "runtime-checks": NOT_EXEC})
check("D one not_executed -> rc 1 + not_executed_count 1", rc == 1 and rec["not_executed_count"] == 1)

# E. missing status file
rc, rec = case({n: PASS for n in EXPECTED if n != "dockerfile-audit"})
check("E missing file -> rc 1 + classified fail", rc == 1 and "dockerfile-audit" in str(rec["gates"]))
# the missing gate should read "missing" and classify as fail
g = next(g for g in rec["gates"] if g["name"] == "dockerfile-audit")
check("E missing -> status missing", g["status"] == "missing" and g["kind"] == "fail", str(g))

# F. empty status file
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text("", encoding="utf-8")
    rc, rec = run(d)
check("F empty files -> all missing -> rc 1", rc == 1 and rec["gate_count"] == 4 and rec["passed_count"] == 0)

# G. illegal status value
rc, rec = case({**{n: PASS for n in EXPECTED}, "build": "garbage_value"})
g = next(g for g in rec["gates"] if g["name"] == "build")
check("G illegal status -> classified fail", rc == 1 and g["kind"] == "fail", str(g))

# H. output directory does not exist
done = subprocess.run([str(PY), str(SUMMARY), "/nonexistent/dir/xyz"],
                      capture_output=True, text=True, encoding="utf-8")
check("H nonexistent dir -> non-zero (no silent pass)", done.returncode != 0, f"rc={done.returncode}")

# I. JSON write failure (read-only dir is hard to simulate portably; make dir a file)
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text(PASS + "\n", encoding="utf-8")
    # sabotage: make r43-test-summary.json a directory so write fails
    (d / "r43-test-summary.json").mkdir()
    done = subprocess.run([str(PY), str(SUMMARY), str(d)],
                          capture_output=True, text=True, encoding="utf-8")
    check("I json write failure -> rc 1", done.returncode == 1, f"rc={done.returncode}")

# J. multiple gates fail
rc, rec = case({**{n: PASS for n in EXPECTED}, "build": FAIL, "runtime-checks": NOT_EXEC})
check("J multiple fail -> rc 1 + failed>=1 + not_executed>=1",
      rc == 1 and rec["failed_count"] >= 1 and rec["not_executed_count"] >= 1)

# K. gate count mismatch: registry is fixed at 4; a 5th status is simply ignored.
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text(PASS + "\n", encoding="utf-8")
    (d / "extra-gate.status").write_text(PASS + "\n", encoding="utf-8")
    rc, rec = run(d)
check("K extra gate ignored, gate_count stays 4", rc == 0 and rec["gate_count"] == 4)

# L. pass+fail mixed must not show pass
rc, rec = case({**{n: PASS for n in EXPECTED}, "build": FAIL, "image-metadata": FAIL})
check("L mixed -> overall fail", rc == 1 and rec["overall_status"] == "fail", rec["overall_status"])

width = max(len(n) for n, _, _ in results)
for name, ok, detail in results:
    print(f"[{'PASS' if ok else 'FAIL'}] {name:<52} {'' if ok else detail}")
print(f"\n{sum(1 for _, k, _ in results if k)}/{len(results)} checks passed")
sys.exit(0 if all(k for _, k, _ in results) else 1)