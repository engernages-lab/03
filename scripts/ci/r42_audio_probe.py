#!/usr/bin/env python3
"""R.4.2: exercise the audio stack from the production environment on Linux.

Separate from the inference probe on purpose: importing the stack, loading
libsndfile and running the model are three different claims.
"""

from __future__ import annotations

import argparse
import importlib
import json
import os
import sys

PACKAGES = [
    ("basic_pitch", "__version__"),
    ("onnxruntime", "__version__"),
    ("numpy", "__version__"),
    ("scipy", "__version__"),
    ("numba", "__version__"),
    ("llvmlite", "__version__"),
    ("librosa", "__version__"),
    ("resampy", "__version__"),
    ("soundfile", "__version__"),
    ("audioread", "__version__"),
    ("sklearn", "__version__"),
    ("cryptography", "__version__"),
    ("fastapi", "__version__"),
    ("starlette", "__version__"),
    ("pydantic", "VERSION"),
    ("sqlalchemy", "__version__"),
]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", default="/fixtures/melody.wav")
    args = parser.parse_args(argv)

    report: dict = {"versions": {}, "failures": []}

    for name, attribute in PACKAGES:
        try:
            module = importlib.import_module(name)
            report["versions"][name] = getattr(module, attribute, "n/a")
            print(f"OK    {name:<14} {report['versions'][name]}")
        except Exception as exc:  # noqa: BLE001
            report["failures"].append(f"{name}: {type(exc).__name__}: {exc}")
            print(f"FAIL  {name:<14} {type(exc).__name__}: {exc}")

    try:
        from basic_pitch import ICASSP_2022_MODEL_PATH

        report["model"] = {"path": str(ICASSP_2022_MODEL_PATH),
                           "bytes": os.path.getsize(ICASSP_2022_MODEL_PATH)}
        print(f"OK    model        {report['model']['path']} ({report['model']['bytes']} bytes)")
    except Exception as exc:  # noqa: BLE001
        report["failures"].append(f"model weights: {type(exc).__name__}: {exc}")
        print(f"FAIL  model        {type(exc).__name__}: {exc}")

    try:
        import soundfile

        info = soundfile.info(args.fixture)
        report["libsndfile"] = {"format": info.format, "samplerate": info.samplerate,
                                "channels": info.channels, "frames": info.frames}
        print(f"OK    libsndfile   {info.format} {info.samplerate} Hz {info.channels} ch")
    except Exception as exc:  # noqa: BLE001
        report["failures"].append(f"libsndfile: {type(exc).__name__}: {exc}")
        print(f"FAIL  libsndfile   {type(exc).__name__}: {exc}")

    print(json.dumps(report, indent=2))
    if report["failures"]:
        print("PROBLEMS:", report["failures"])
        return 1
    print(f"audio probe OK: {len(report['versions'])} packages imported")
    return 0


if __name__ == "__main__":
    sys.exit(main())
