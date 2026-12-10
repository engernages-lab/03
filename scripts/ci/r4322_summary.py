#!/usr/bin/env python3
"""R.4.3.2.2: gate the API & frontend SPA integration on its six status files.

Contract mirrors r42/r43/r4321 summaries: missing/empty/illegal status is a failure,
`skip` and `not_executed` never count as pass, and any failure (or an unexpected
skip) fails the whole phase. `overall_status` is `pass` only when all six gates are
`pass`.

Usage: python scripts/ci/r4322_summary.py <evidence-dir>
"""

from __future__ import annotations

import json
import os
import pathlib
import sys
from datetime import datetime, timezone

EXPECTED = [
    "g1-api-verification",
    "g2-static-assets",
    "g3-spa-routing",
    "g4-frontend-backend",
    "g5-access-gate",
    "g6-regression",
]

LOG_FOR = {
    "g1-api-verification": "api-verification.log",
    "g2-static-assets": "static-assets.log",
    "g3-spa-routing": "spa-routing.log",
    "g4-frontend-backend": "frontend-backend.log",
    "g5-access-gate": "access-gate.log",
    "g6-regression": "regression.log",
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
    if status in ("skip", "skipped"):
        return "skip"
    if status == "missing":
        return "fail"
    # fail:<reason> and any illegal value -> fail (never pass)
    return "fail"


def build_record(directory: pathlib.Path, statuses: dict[str, str]) -> dict:
    gates = []
    counts = {"pass": 0, "fail": 0, "skip": 0}
    for name in EXPECTED:
        raw = statuses[name]
        kind = classify(raw)
        counts[kind] += 1
        gates.append({"name": name, "status": raw, "kind": kind, "reason": LOG_FOR[name]})

    overall = "pass" if all(classify(v) == "pass" for v in statuses.values()) else "fail"

    # commit-sha integrity: if evidence carries an expected HEAD and it disagrees
    # with GITHUB_SHA, that is a hard failure (evidence for the wrong commit).
    mismatch = False
    sha_file = directory / "commit-sha.txt"
    env_sha = os.environ.get("GITHUB_SHA")
    if sha_file.exists():
        recorded = sha_file.read_text(encoding="utf-8").strip()
        if env_sha and recorded != env_sha:
            mismatch = True
            overall = "fail"

    evidence_files = sorted(p.name for p in directory.iterdir() if p.is_file())

    return {
        "stage": "R.4.3.2.2",
        "commit_sha": env_sha or os.environ.get("EXPECTED_SHA") or None,
        "branch": os.environ.get("GITHUB_REF_NAME"),
        "workflow_run_id": os.environ.get("GITHUB_RUN_ID"),
        "overall_status": overall,
        "passed_count": counts["pass"],
        "failed_count": counts["fail"],
        "skipped_count": counts["skip"],
        "gate_count": len(EXPECTED),
        "commit_sha_mismatch": mismatch,
        "gates": gates,
        "evidence_files": evidence_files,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


def build_markdown(record: dict) -> str:
    lines = ["", "| check | status | log |", "| --- | --- | --- |"]
    for gate in record["gates"]:
        lines.append(f"| {gate['name']} | {gate['status']} | `{gate['reason']}` |")
    lines.append("")
    lines.append(f"overall: {record['overall_status']} "
                 f"({record['passed_count']} pass / {record['failed_count']} fail / "
                 f"{record['skipped_count']} skip)")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args:
        print("usage: r4322_summary.py <evidence-dir>", file=sys.stderr)
        return 2
    directory = pathlib.Path(args[0])

    statuses = {name: read_status(directory, name) for name in EXPECTED}

    record = build_record(directory, statuses)
    summary_path = directory / "r4322-test-summary.json"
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
    if record["commit_sha_mismatch"]:
        failed.append("commit-sha-mismatch")
    for name in failed:
        print(f"::error title={name}::{statuses.get(name, 'mismatch')} (see {LOG_FOR.get(name, 'commit-sha.txt')})")
    if failed:
        print("FAILED CHECKS:", failed)
        return 1
    print(f"all {len(EXPECTED)} integration checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())