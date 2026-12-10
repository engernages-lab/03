#!/usr/bin/env python3
"""Unit tests for scripts/ci/r4321_summary.py.

Real subprocess execution of the summary script; asserts exit code + JSON content.
"""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile

REPO = pathlib.Path(r"D:\pocketscore-r4321")
SUMMARY = REPO / "scripts/ci/r4321_summary.py"
PY = pathlib.Path(r"D:\AI扒谱工具\backend\.venv\Scripts\python.exe")

EXPECTED = ["image-build", "container-start", "docker-healthcheck", "http-smoke"]


def run(directory: pathlib.Path) -> tuple[int, dict | None]:
    env = dict(os.environ)
    env["GITHUB_STEP_SUMMARY"] = str(directory / "summary.md")
    env["GITHUB_RUN_ID"] = "0"
    done = subprocess.run([str(PY), str(SUMMARY), str(directory)],
                          capture_output=True, text=True, encoding="utf-8", env=env)
    p = directory / "r4321-test-summary.json"
    rec = json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
    return done.returncode, rec


def case(statuses: dict[str, str | None]) -> tuple[int, dict | None]:
    with tempfile.TemporaryDirectory() as raw:
        d = pathlib.Path(raw)
        for name in EXPECTED:
            if statuses.get(name) is not None:
                (d / f"{name}.status").write_text(statuses[name] + "\n", encoding="utf-8")
        return run(d)


results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))


# A all pass
rc, rec = case({n: "pass" for n in EXPECTED})
check("A all pass rc0", rc == 0 and rec["overall_status"] == "pass", f"rc={rc}")

# B one fail
rc, rec = case({**{n: "pass" for n in EXPECTED}, "container-start": "fail:exit_1"})
check("B one fail rc1", rc == 1 and rec["overall_status"] == "fail" and rec["failed_count"] == 1)

# C skip
rc, rec = case({**{n: "pass" for n in EXPECTED}, "docker-healthcheck": "skip"})
check("C skip rc1 skipped_count1", rc == 1 and rec["skipped_count"] == 1)

# D not_executed
rc, rec = case({**{n: "pass" for n in EXPECTED}, "http-smoke": "fail:not_executed"})
check("D not_executed rc1", rc == 1 and rec["not_executed_count"] == 1)

# E missing file
rc, rec = case({n: "pass" for n in EXPECTED if n != "image-build"})
g = next(g for g in rec["gates"] if g["name"] == "image-build")
check("E missing -> status missing/kind fail", rc == 1 and g["status"] == "missing" and g["kind"] == "fail")

# F all empty
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text("", encoding="utf-8")
    rc, rec = run(d)
check("F empty -> rc1 passed0", rc == 1 and rec["passed_count"] == 0)

# G illegal value
rc, rec = case({**{n: "pass" for n in EXPECTED}, "image-build": "garbage"})
g = next(g for g in rec["gates"] if g["name"] == "image-build")
check("G illegal -> kind fail rc1", rc == 1 and g["kind"] == "fail")

# H nonexistent dir
done = subprocess.run([str(PY), str(SUMMARY), "/nonexistent/r4321"],
                      capture_output=True, text=True, encoding="utf-8")
check("H nonexistent dir rc!=0", done.returncode != 0, f"rc={done.returncode}")

# I json write failure
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text("pass\n", encoding="utf-8")
    (d / "r4321-test-summary.json").mkdir()
    done = subprocess.run([str(PY), str(SUMMARY), str(d)], capture_output=True, text=True, encoding="utf-8")
check("I json write fail rc1", done.returncode == 1, f"rc={done.returncode}")

# J multiple fail
rc, rec = case({**{n: "pass" for n in EXPECTED}, "image-build": "fail:exit_1",
                "docker-healthcheck": "fail:unhealthy"})
check("J multiple rc1 failed2", rc == 1 and rec["failed_count"] == 2)

# K gate count fixed
with tempfile.TemporaryDirectory() as raw:
    d = pathlib.Path(raw)
    for n in EXPECTED:
        (d / f"{n}.status").write_text("pass\n", encoding="utf-8")
    (d / "extra.status").write_text("pass\n", encoding="utf-8")
    rc, rec = run(d)
check("K extra ignored gate_count4", rc == 0 and rec["gate_count"] == 4)

# L mixed
rc, rec = case({**{n: "pass" for n in EXPECTED}, "image-build": "fail:exit_3",
                "http-smoke": "fail:health_500"})
check("L mixed overall fail", rc == 1 and rec["overall_status"] == "fail")

width = max(len(n) for n, _, _ in results)
for name, ok, detail in results:
    print(f"[{'PASS' if ok else 'FAIL'}] {name:<42} {'' if ok else detail}")
print(f"\n{sum(1 for _, k, _ in results if k)}/{len(results)} checks passed")
sys.exit(0 if all(k for _, k, _ in results) else 1)