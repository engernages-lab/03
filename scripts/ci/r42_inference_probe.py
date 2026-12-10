#!/usr/bin/env python3
"""R.4.2: real Basic Pitch inference from the production environment.

Importing the package is not evidence; this loads the bundled ONNX graph and runs
the model over the repository's synthetic fixture, then validates the note fields.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import wave


def fixture_info(path: str) -> dict:
    with wave.open(path, "rb") as handle:
        return {
            "path": path,
            "channels": handle.getnchannels(),
            "framerate": handle.getframerate(),
            "frames": handle.getnframes(),
            "seconds": round(handle.getnframes() / float(handle.getframerate()), 3),
        }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", default="/fixtures/melody.wav")
    args = parser.parse_args(argv)

    meta = fixture_info(args.fixture)

    start = time.perf_counter()
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict

    import_seconds = time.perf_counter() - start

    start = time.perf_counter()
    _model_output, midi_data, note_events = predict(args.fixture, ICASSP_2022_MODEL_PATH)
    predict_seconds = time.perf_counter() - start

    notes = [{"start": round(float(event[0]), 6), "end": round(float(event[1]), 6),
              "pitch": int(event[2]), "amplitude": round(float(event[3]), 6)}
             for event in note_events]

    report = {
        "fixture": meta,
        "model": {"path": str(ICASSP_2022_MODEL_PATH),
                  "bytes": os.path.getsize(ICASSP_2022_MODEL_PATH)},
        "import_seconds": round(import_seconds, 3),
        "predict_seconds": round(predict_seconds, 3),
        "note_count": len(notes),
        "notes": notes,
    }
    print(json.dumps(report, indent=2))

    problems: list[str] = []
    if not notes:
        problems.append("no note events returned")
    for note in notes:
        if not (0 <= note["start"] < note["end"]):
            problems.append(f"bad timing window: {note}")
        if not (21 <= note["pitch"] <= 108):
            problems.append(f"pitch outside the MIDI piano range: {note}")
    if midi_data is None:
        problems.append("midi object is None")

    if problems:
        print("PROBLEMS:", problems)
        return 1
    print(f"inference OK: {len(notes)} notes in {report['predict_seconds']}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
