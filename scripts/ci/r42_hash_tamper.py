#!/usr/bin/env python3
"""R.4.2: copy a lock file with exactly one hash flipped.

The negative test only means something if the tampering is real and the original
file is provably untouched, so this prints both hashes and the copy's own SHA256.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys

MARKER = "--hash=sha256:"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("destination", type=pathlib.Path)
    args = parser.parse_args(argv)

    source_text = args.source.read_text(encoding="utf-8")
    if MARKER not in source_text:
        print(f"no {MARKER} marker in {args.source}")
        return 1

    index = source_text.index(MARKER) + len(MARKER)
    original = source_text[index:index + 64]
    if len(original) != 64:
        print(f"unexpected hash length: {original!r}")
        return 1

    replacement = ("0" if original[0] != "0" else "1") + original[1:]
    tampered = source_text[:index] + replacement + source_text[index + 64:]
    args.destination.write_text(tampered, encoding="utf-8")

    record = {
        "source": str(args.source),
        "source_sha256": hashlib.sha256(args.source.read_bytes()).hexdigest(),
        "destination": str(args.destination),
        "destination_sha256": hashlib.sha256(args.destination.read_bytes()).hexdigest(),
        "original_hash": original,
        "tampered_hash": replacement,
        "hashes_changed": 1,
    }
    print(json.dumps(record, indent=2))

    if record["source_sha256"] == record["destination_sha256"]:
        print("PROBLEM: the tampered copy is identical to the source")
        return 1
    if original == replacement:
        print("PROBLEM: the hash was not modified")
        return 1
    print("tamper OK: exactly one hash differs, the source file is untouched")
    return 0


if __name__ == "__main__":
    sys.exit(main())
