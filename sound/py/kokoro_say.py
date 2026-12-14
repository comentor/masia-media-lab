"""Say one sentence with Kokoro-82M through kokoro-onnx and write it as a 16-bit mono WAV.

Reads one JSON request on stdin: {"text", "voice", "speed", "lang", "model", "voices", "out"}. Only a stock voice of the voices
file, by name. Run by sound/src/adapters/kokoro.ts; needs `pip install kokoro-onnx soundfile` (see sound/README.md).
"""
import json
import sys

import soundfile as sf
from kokoro_onnx import Kokoro


def main() -> int:
    req = json.load(sys.stdin)
    kokoro = Kokoro(req["model"], req["voices"])
    if req["voice"] not in kokoro.get_voices():
        print(f"no stock voice {req['voice']!r} in {req['voices']}", file=sys.stderr)
        return 2
    samples, rate = kokoro.create(req["text"], voice=req["voice"], speed=float(req["speed"]), lang=req["lang"])
    sf.write(req["out"], samples, rate, subtype="PCM_16")
    return 0


if __name__ == "__main__":
    sys.exit(main())
