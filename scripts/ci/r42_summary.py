#!/usr/bin/env python3
"""R.4.2: gate the workflow on the fourteen evidence status files.

Same contract as the R.4.1-B.1 summary: a missing file is a failure, an empty file
is a failure, anything other than `pass` is a failure, and every failing check is
emitted as a GitHub error annotation plus a row in the job summary.

The model package is one of the fourteen: basic-pitch lives outside the hashed lock
files and is verified by its own step, so it carries its own status.

Usage: python scripts/ci/r42_summary.py r42-evidence
"""

from __future__ import annotations

import json
import os
import pathlib
import sys

EXPECTED = [
    "environment",
    "production-lock-audit",
    "production-install",
    "production-pip-check",
    "production-isolation",
    "development-lock-audit",
    "development-install",
    "development-tools",
    "hash-negative-test",
    "audio-dependencies",
    "inference",
    "backend-tests",
    "security-audit",
    "model-package",
]

LOG_FOR = {
    "environment": "environment.log",
    "production-lock-audit": "production-lock-audit.log",
    "production-install": "production-install.log",
    "production-pip-check": "production-pip-check.log",
    "production-isolation": "production-isolation.log",
    "development-lock-audit": "development-lock-audit.log",
    "development-install": "development-install.log",
    "development-tools": "development-tools.log",
    "hash-negative-test": "hash-negative-test.log",
    "audio-dependencies": "audio-dependencies.log",
    "inference": "basic-pitch-inference.log",
    "backend-tests": "backend-tests.log",
    "security-audit": "security-audit.log",
    "model-package": "model-package.log",
}


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args:
        print("usage: r42_summary.py <evidence-dir>")
        return 2
    directory = pathlib.Path(args[0])

    status: dict[str, str] = {}
    for name in EXPECTED:
        path = directory / f"{name}.status"
        status[name] = path.read_text(encoding="utf-8").strip() if path.exists() else "missing"

    security_path = directory / "security-summary.json"
    security = json.loads(security_path.read_text(encoding="utf-8")) if security_path.exists() else {}

    record = {
        "phase": "R.4.2",
        "workflow": os.environ.get("GITHUB_WORKFLOW"),
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "commit_sha": os.environ.get("GITHUB_SHA"),
        "branch": os.environ.get("GITHUB_REF_NAME"),
        "runner_os": os.environ.get("RUNNER_OS"),
        "started_at": (directory / "started-at.txt").read_text(encoding="utf-8").strip()
        if (directory / "started-at.txt").exists() else None,
        "install_seconds": os.environ.get("install_seconds"),
        "dev_install_seconds": os.environ.get("dev_install_seconds"),
        "checks": status,
        "security": security,
    }
    (directory / "r42-test-summary.json").write_text(json.dumps(record, indent=2), encoding="utf-8")

    lines = ["", "| check | status | log |", "| --- | --- | --- |"]
    for name in EXPECTED:
        lines.append(f"| {name} | {status[name]} | `{LOG_FOR[name]}` |")

    # security-summary.json is {"summary": {...}, "findings": [...]}. Earlier
    # versions iterated `security.items()`, which treated the "summary" dict as a
    # findings list and crashed with `'str' object has no attribute 'get'` as soon
    # as the first advisory was recorded. Use the findings list, grouped by scope.
    findings_list = (
        security.get("findings")
        if isinstance(security, dict) and isinstance(security.get("findings"), list)
        else None
    )
    if findings_list:
        lines += ["", "### advisories", ""]
        by_scope: dict[str, list[dict]] = {}
        for item in findings_list:
            if not isinstance(item, dict):
                continue
            scopes = item.get("scopes") or item.get("scope") or "unknown"
            if isinstance(scopes, list):
                scope = ",".join(sorted(str(s) for s in scopes))
            else:
                scope = str(scopes)
            by_scope.setdefault(scope, []).append(item)
        for scope, items in sorted(by_scope.items()):
            ids = sorted({str(i.get("id")) for i in items if i.get("id")})
            lines.append(f"- {scope}: {len(items)} advisories {', '.join(ids) if ids else 'n/a'}")
    summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_file:
        with open(summary_file, "a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")

    print(json.dumps(record, indent=2))

    failed = [name for name in EXPECTED if status[name] != "pass"]
    for name in failed:
        print(f"::error title={name}::{status[name]} (see {LOG_FOR[name]})")
    if failed:
        print("FAILED CHECKS:", failed)
        return 1
    print(f"all {len(EXPECTED)} gating checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
