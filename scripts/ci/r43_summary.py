#!/usr/bin/env python3
"""R.4.3: gate the Docker runtime verification on its four evidence status files.

Replaces the inline heredoc in the workflow's "Summarise the evidence" step, so the
logic lives in a plain Python file that can be compiled, unit-tested and executed
independently instead of being embedded in YAML (where a re-indent once mangled it).

Contract (identical to r42_summary.py): a missing file is `missing`, an empty file
is `missing`, anything other than `pass` is a failure, and the process exits non-zero
whenever any gate is not `pass`.

Usage: python scripts/ci/r43_summary.py <evidence-dir>
"""

from __future__ import annotations

import json
import os
import pathlib
import sys

EXPECTED = ["dockerfile-audit", "build", "image-metadata", "runtime-checks"]

LOG_FOR = {
    "dockerfile-audit": "dockerfile-audit.log",
    "build": "docker-build.log",
    "image-metadata": "image-metadata.log",
    "runtime-checks": "runtime-checks.log",
}


def read_status(directory: pathlib.Path, name: str) -> str:
    path = directory / f"{name}.status"
    if not path.exists():
        return "missing"
    text = path.read_text(encoding="utf-8").strip()
    return text if text else "missing"


def classify(status: str) -> str:
    """Map a raw status value to one of pass/fail/skip/not_executed."""
    if status == "pass":
        return "pass"
    if status.startswith("fail:"):
        if status == "fail:not_executed":
            return "not_executed"
        return "fail"
    if status in ("skip", "skipped"):
        return "skip"
    # unknown / empty / anything else: treat as failure, never as pass
    return "fail"


def build_record(directory: pathlib.Path, statuses: dict[str, str]) -> dict:
    gates = []
    counts = {"pass": 0, "fail": 0, "skip": 0, "not_executed": 0}
    for name in EXPECTED:
        raw = statuses[name]
        kind = classify(raw)
        counts[kind] += 1
        gates.append({"name": name, "status": raw, "kind": kind,
                      "reason": LOG_FOR[name]})
    overall = "pass" if all(classify(v) == "pass" for v in statuses.values()) else "fail"
    return {
        "phase": "R.4.3",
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
        print("usage: r43_summary.py <evidence-dir>", file=sys.stderr)
        return 2
    directory = pathlib.Path(args[0])

    statuses = {name: read_status(directory, name) for name in EXPECTED}

    # Write the JSON even when gates fail, so evidence survives failure. Writing to
    # the evidence dir is deliberate; a failure to write is itself a hard exit 1
    # (never a silent pass).
    record = build_record(directory, statuses)
    summary_path = directory / "r43-test-summary.json"
    try:
        summary_path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    except OSError as exc:
        print(f"::error title=summary::cannot write {summary_path}: {exc}", file=sys.stderr)
        return 1

    # Human summary into the job summary file, if wired.
    summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_file:
        try:
            with open(summary_file, "a", encoding="utf-8") as handle:
                handle.write(build_markdown(record) + "\n")
        except OSError:
            pass  # job summary is best-effort; the JSON is the authoritative artefact

    print(json.dumps(record, indent=2))

    failed = [name for name in EXPECTED if classify(statuses[name]) != "pass"]
    for name in failed:
        print(f"::error title={name}::{statuses[name]} (see {LOG_FOR[name]})")
    if failed:
        print("FAILED CHECKS:", failed)
        return 1
    print(f"all {len(EXPECTED)} docker runtime checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())