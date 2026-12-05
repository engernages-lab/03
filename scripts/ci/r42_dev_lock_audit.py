#!/usr/bin/env python3
"""R.4.2: prove the development lock is a complete environment.

`requirements-dev.txt` starts with `-r requirements.txt`, and the compiled
`requirements-dev.lock` therefore contains the production set plus the test/lint
tooling. That makes it installable on its own with --require-hashes, which is what
the workflow does. This script checks that claim instead of assuming it.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

PIN = re.compile(r"^([A-Za-z0-9_.-]+)==([^\s;\\]+)", re.M)
TOOLS = ("pytest", "pytest-asyncio", "ruff")


def pins(path: pathlib.Path) -> dict[str, str]:
    return {match.group(1).lower(): match.group(2)
            for match in PIN.finditer(path.read_text(encoding="utf-8"))}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--production", type=pathlib.Path,
                        default=pathlib.Path("backend/requirements.lock"))
    parser.add_argument("--development", type=pathlib.Path,
                        default=pathlib.Path("backend/requirements-dev.lock"))
    parser.add_argument("--json-out", type=pathlib.Path, default=None)
    args = parser.parse_args(argv)

    production = pins(args.production)
    development = pins(args.development)

    missing = sorted(set(production) - set(development))
    extra = sorted(set(development) - set(production))
    tools = {name: development.get(name) for name in TOOLS}

    report = {
        "production_pins": len(production),
        "development_pins": len(development),
        "dev_covers_production": not missing,
        "missing_from_development": missing,
        "dev_only_packages": extra,
        "tooling": tools,
    }
    print(json.dumps(report, indent=2))
    if args.json_out:
        args.json_out.write_text(json.dumps(report, indent=2), encoding="utf-8")

    problems = []
    if missing:
        problems.append(f"development lock is missing production packages: {missing}")
    for name, version in tools.items():
        if version is None:
            problems.append(f"{name} is not pinned in the development lock")
    if problems:
        for problem in problems:
            print(f"PROBLEM: {problem}")
        return 1
    print("dev lock audit OK: complete environment (production + tooling)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
