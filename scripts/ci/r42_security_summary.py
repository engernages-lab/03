#!/usr/bin/env python3
"""R.4.2: turn the project's audit summary into a gate decision.

`scripts/ci/python_audit.py` exits non-zero whenever it finds advisories, so its
exit code cannot be the gate. This reads its summary JSON and decides:

  * scan failed / not verified  -> fail (a clean result cannot be claimed)
  * CRITICAL or HIGH at runtime -> fail (blocking, per the phase rules)
  * MODERATE / LOW              -> pass, but recorded (setuptools is the known case)
"""

from __future__ import annotations

import json
import pathlib
import sys

RUNTIME_SCOPES = {"production", "model", "combined"}


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args:
        print("usage: r42_security_summary.py <audit-out-dir> [evidence-dir]")
        return 2

    audit_dir = pathlib.Path(args[0])
    evidence_dir = pathlib.Path(args[1]) if len(args) > 1 else audit_dir.parent
    summary_path = audit_dir / "python-audit-summary.json"

    if not summary_path.exists():
        print(f"no audit summary at {summary_path}")
        return 1

    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    counts = summary.get("severity_counts") or {}
    findings = summary.get("findings") or []

    by_scope: dict[str, list[dict]] = {}
    for finding in findings:
        scope = str(finding.get("scope") or "unknown")
        by_scope.setdefault(scope, []).append(finding)

    print(json.dumps({
        "scan_status": summary.get("scan_status"),
        "vulnerability_status": summary.get("vulnerability_status"),
        "severity_counts": counts,
        "findings": len(findings),
        "scopes": sorted(by_scope),
    }, indent=2))

    for finding in findings:
        print(f"  {finding.get('band', '?'):<9} {finding.get('package')}=={finding.get('version')} "
              f"{finding.get('id')} runtime={finding.get('runtime_included')} "
              f"fix={','.join(finding.get('fix_versions') or [])}")

    (evidence_dir / "security-summary.json").write_text(
        json.dumps({"summary": {"scan_status": summary.get("scan_status"),
                                "vulnerability_status": summary.get("vulnerability_status"),
                                "severity_counts": counts},
                    "findings": findings}, indent=2), encoding="utf-8")

    if summary.get("scan_status") != "COMPLETED":
        print("::error title=security-audit::the advisory scan did not complete")
        return 1

    blocking = [finding for finding in findings
                if str(finding.get("band") or "").upper() in {"CRITICAL", "HIGH"}
                and finding.get("runtime_included")]
    if blocking:
        for finding in blocking:
            print(f"::error title=security-audit::{finding.get('package')} "
                  f"{finding.get('band')} {finding.get('id')} ships in the image")
        return 1

    print(f"security audit OK: {counts.get('CRITICAL', 0)} critical, {counts.get('HIGH', 0)} high, "
          f"{counts.get('MODERATE', 0)} moderate, {counts.get('LOW', 0)} low")
    return 0


if __name__ == "__main__":
    sys.exit(main())
