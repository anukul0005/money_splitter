"""The app's own narrator voice (Kokoro, an open-source neural voice -
Apache-2.0), run as a process of its own by tts.py so that its memory never
counts against the API: if the machine runs short, this is what stops.

    python tts_worker.py <data dir>

Fetches the model into <data dir>/models the first time. Then one JSON
request per line on stdin - {"id", "text", "voice", "lang", "speed", "out"} -
writes the audio (MP3, or WAV without an encoder) to "out" and answers on
stdout with {"id", "ok", "dur", "secs"} or {"id", "ok": false, "err"}.
"voice" is a Kokoro voice ("af_heart") or an even blend of two
("am_michael+am_fenrir")."""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request

BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
MODEL = os.environ.get("TTS_MODEL_FILE", "kokoro-v1.0.onnx")
VOICES = "voices-v1.0.bin"

# Our answers go to the real stdout; anything a library prints goes to stderr
_out = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
os.dup2(2, 1)


def say(**kw) -> None:
    _out.write(json.dumps(kw) + "\n")
    _out.flush()


def fetch(d: str, name: str) -> str:
    path = os.path.join(d, name)
    if not os.path.exists(path):
        os.makedirs(d, exist_ok=True)
        say(status=f"downloading {name}")
        tmp = path + ".part"
        urllib.request.urlretrieve(BASE + name, tmp)
        os.replace(tmp, path)
    return path


def encode(audio, sr: int, out: str) -> None:
    import numpy as np
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    tmp = out + ".part"
    os.makedirs(os.path.dirname(out), exist_ok=True)
    try:
        import lameenc
        enc = lameenc.Encoder()
        enc.set_bit_rate(64)
        enc.set_in_sample_rate(sr)
        enc.set_channels(1)
        enc.set_quality(2)
        data = enc.encode(pcm) + enc.flush()
    except ImportError:
        import io
        import wave
        b = io.BytesIO()
        with wave.open(b, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes(pcm)
        data = b.getvalue()
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, out)


def main() -> None:
    models = os.path.join(sys.argv[1], "models")
    model, voices = fetch(models, MODEL), fetch(models, VOICES)
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    o = ort.SessionOptions()
    o.enable_cpu_mem_arena = False          # hand memory back after each sentence
    o.intra_op_num_threads = max(1, min(4, os.cpu_count() or 1))
    k = Kokoro.from_session(ort.InferenceSession(model, o, providers=["CPUExecutionProvider"]), voices)
    styles: dict = {}

    def style(v: str):
        if v not in styles:
            parts = v.split("+")
            s = sum(k.get_voice_style(p) for p in parts) / len(parts)
            styles[v] = s
        return styles[v]

    say(ready=True, model=MODEL, threads=o.intra_op_num_threads)
    for line in sys.stdin:
        try:
            req = json.loads(line)
        except ValueError:
            continue
        t = time.time()
        try:
            audio, sr = k.create(req["text"], voice=style(req["voice"]), speed=float(req.get("speed", 1)),
                                 lang=req.get("lang", "en-us"))
            encode(audio, sr, req["out"])
            say(id=req["id"], ok=True, dur=round(len(audio) / sr, 2), secs=round(time.time() - t, 2))
        except Exception as e:      # one bad sentence mustn't end the worker
            say(id=req.get("id"), ok=False, err=f"{type(e).__name__}: {e}"[:300])


if __name__ == "__main__":
    main()
