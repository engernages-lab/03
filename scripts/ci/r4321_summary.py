#!/usr/bin/env python3
"""R.4.3.2.1: gate the container-startup verification on its four status files.

Same contract as r42_summary.py / r43_summary.py: a missing file is `missing`, an
empty file is `missing`, anything other than `pass` fails, and the process exits
non-zero whenever any gate is not `pass`.

Usage: python scripts/ci/r4321_summary.py <evidence-dir>
"""

from __future__ import annotations

import json
import os
import pathlib
import sys

EXPECTED = ["image-build", "container-start", "docker-healthcheck", "http-smoke"]

LOG_FOR = {
    "image-build": "docker-build.log",
    "container-start": "container-start.log",
    "docker-healthcheck": "healthcheck.log",
    "http-smoke": "http-smoke.log",
}


def read_status(directory: pathlib.Path, name: str) -> str:
    path = directory / f"{name}.status"
    if not path.exists():
        return "missing"
    text = path.read_text(encoding="utf-8").strip()
    return text if text else "missing"


def classify(status: str) -> str:
    if status == "pass":
        return "pass"
    if status.startswith("fail:"):
        if status == "fail:not_executed":
            return "not_executed"
        return "fail"
    if status in ("skip", "skipped"):
        return "skip"
    return "fail"


def build_record(directory: pathlib.Path, statuses: dict[str, str]) -> dict:
    gates = []
    counts = {"pass": 0, "fail": 0, "skip": 0, "not_executed": 0}
    for name in EXPECTED:
        raw = statuses[name]
        kind = classify(raw)
        counts[kind] += 1
        gates.append({"name": name, "status": raw, "kind": kind, "reason": LOG_FOR[name]})
    overall = "pass" if all(classify(v) == "pass" for v in statuses.values()) else "fail"
    return {
        "phase": "R.4.3.2.1",
        "workflow": os.environ.get("GITHUB_WORKFLOW"),
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "commit_sha": os.environ.get("GITHUB_SHA"),
        "branch": os.environ.get("GITHUB_REF_NAME"),
        "runner_os": os.environ.get("RUNNER_OS"),
        "started_at": (directory / "started-at.txt").read_text(encoding="utf-8").strip()
        if (directory / "started-at.txt").exists() else None,
        "overall_status": overall,
        "gate_count": len(EXPECTED),
        "passed_count": counts["pass"],
        "failed_count": counts["fail"],
        "skipped_count": counts["skip"],
        "not_executed_count": counts["not_executed"],
        "gates": gates,
    }


def build_markdown(record: dict) -> str:
    lines = ["", "| check | status | log |", "| --- | --- | --- |"]
    for gate in record["gates"]:
        lines.append(f"| {gate['name']} | {gate['status']} | `{gate['reason']}` |")
    lines.append("")
    lines.append(f"overall: {record['overall_status']} "
                 f"({record['passed_count']} pass / {record['failed_count']} fail / "
                 f"{record['skipped_count']} skip / {record['not_executed_count']} not_executed)")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args:
        print("usage: r4321_summary.py <evidence-dir>", file=sys.stderr)
        return 2
    directory = pathlib.Path(args[0])

    statuses = {name: read_status(directory, name) for name in EXPECTED}

    record = build_record(directory, statuses)
    summary_path = directory / "r4321-test-summary.json"
    try:
        summary_path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    except OSError as exc:
        print(f"::error title=summary::cannot write {summary_path}: {exc}", file=sys.stderr)
        return 1

    summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_file:
        try:
            with open(summary_file, "a", encoding="utf-8") as handle:
                handle.write(build_markdown(record) + "\n")
        except OSError:
            pass

    print(json.dumps(record, indent=2))

    failed = [name for name in EXPECTED if classify(statuses[name]) != "pass"]
    for name in failed:
        print(f"::error title={name}::{statuses[name]} (see {LOG_FOR[name]})")
    if failed:
        print("FAILED CHECKS:", failed)
        return 1
    print(f"all {len(EXPECTED)} container startup checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())