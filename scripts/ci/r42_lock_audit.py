#!/usr/bin/env python3
"""R.4.2: audit a uv-compiled lock file before it is installed with hashes.

Checks the properties the phase requires: every entry pinned, every entry carrying
at least one SHA256, no duplicate pins, no direct URLs or VCS sources (those would
bypass hash checking), and - optionally - that named packages are absent.

Usage:
    python scripts/ci/r42_lock_audit.py backend/requirements.lock \
        --forbid pytest,pytest-asyncio,ruff --json-out /tmp/audit.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys

PIN = re.compile(r"^(?P<name>[A-Za-z0-9_.-]+)==(?P<version>[^\s;\\]+)\s*(?P<marker>;.*?)?\s*\\?\s*$")
HASH = re.compile(r"--hash=sha256:(?P<digest>[0-9a-f]{64})")


def audit(path: pathlib.Path, forbid: list[str]) -> dict:
    raw = path.read_bytes()
    pins: list[dict] = []
    current: dict | None = None
    urls: list[str] = []
    unknown: list[str] = []

    for line in raw.decode("utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith(("-r ", "--requirement", "-c ", "--constraint")):
            unknown.append(stripped)
            continue
        if stripped.startswith(("git+", "http://", "https://", "file:")) or " @ " in stripped:
            urls.append(stripped)
            continue
        match = PIN.match(stripped)
        if match:
            current = {"name": match.group("name").lower(), "version": match.group("version"),
                       "marker": (match.group("marker") or "").strip(), "hashes": 0}
            pins.append(current)
            continue
        hit = HASH.search(stripped)
        if hit and current is not None:
            current["hashes"] += 1
            continue
        if stripped.startswith("--hash="):
            continue
        unknown.append(stripped)

    names = [pin["name"] for pin in pins]
    forbidden_present = sorted(set(forbid) & set(names))
    report = {
        "path": str(path),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "bytes": len(raw),
        "pins": len(pins),
        "hashes": sum(pin["hashes"] for pin in pins),
        "duplicates": sorted({name for name in names if names.count(name) > 1}),
        "missing_hashes": [pin["name"] for pin in pins if pin["hashes"] == 0],
        "direct_urls": urls,
        "unparsed_lines": unknown[:10],
        "markers": sorted({pin["marker"] for pin in pins if pin["marker"]}),
        "forbidden_present": forbidden_present,
        "packages": {pin["name"]: pin["version"] for pin in pins},
    }
    problems: list[str] = []
    if report["duplicates"]:
        problems.append(f"duplicate pins: {report['duplicates']}")
    if report["missing_hashes"]:
        problems.append(f"entries without hashes: {report['missing_hashes']}")
    if report["direct_urls"]:
        problems.append(f"direct URLs bypass hash checking: {report['direct_urls']}")
    if report["unparsed_lines"]:
        problems.append(f"unparsed lines: {report['unparsed_lines']}")
    if forbidden_present:
        problems.append(f"forbidden packages present: {forbidden_present}")
    report["problems"] = problems
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lock", type=pathlib.Path)
    parser.add_argument("--forbid", default="", help="comma separated package names")
    parser.add_argument("--json-out", type=pathlib.Path, default=None)
    args = parser.parse_args(argv)

    forbid = [name.strip().lower() for name in args.forbid.split(",") if name.strip()]
    report = audit(args.lock, forbid)
    print(json.dumps(report, indent=2))
    if args.json_out:
        args.json_out.write_text(json.dumps(report, indent=2), encoding="utf-8")

    if report["problems"]:
        for problem in report["problems"]:
            print(f"PROBLEM: {problem}")
        return 1
    print(f"lock audit OK: {report['pins']} pins, {report['hashes']} hashes, "
          f"no duplicates, no missing hashes, no direct URLs")
    return 0


if __name__ == "__main__":
    sys.exit(main())
