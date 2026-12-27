"""Supertonic-3 for the laptop helper (settle_laptop.py), run directly - not
through VoiceStudio, which cuts Hindi short and makes one sentence at a time
for every engine.

Runs in the Python environment VoiceStudio made for Supertonic-3
(%APPDATA%/OmniVoice/engines/supertonic3/supertonic3/.venv) with the model
it downloaded. Reads one JSON request a line on stdin:

    {"text": "...", "lang": "en" | "hi", "voice": "M1", "speed": 0.92, "out": "C:/.../x.wav"}

writes a WAV to `out` and answers one JSON line on stdout: {"ok": true,
"secs": 9.3} or {"ok": false, "error": "..."}.

    python supertonic_worker.py <model_dir>
"""
import ast
import json
import re
import sys

import numpy as np
import soundfile as sf
from supertonic import TTS


DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")      # Devanagari digits: the model only knows 0-9


def say(tts, text, style, lang, speed, steps):
    """Synthesize; characters the model doesn't know are dropped, not fatal."""
    text = text.translate(DIGITS)
    for _ in range(3):
        try:
            return tts.synthesize(text=text, voice_style=style, total_steps=steps, speed=speed, lang=lang)[0]
        except ValueError as e:
            m = re.search(r"unsupported character\(s\): (\[.*\])", str(e))
            if not m:
                raise
            for ch in ast.literal_eval(m.group(1)):
                text = text.replace(ch, " ")
            if not text.strip():
                raise
    raise ValueError("couldn't clean the text")


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")      # Hindi arrives as UTF-8, not the Windows code page
    sys.stdout.reconfigure(encoding="utf-8")
    tts = TTS(model="supertonic-3", model_dir=sys.argv[1], auto_download=False)
    sr = getattr(tts, "sample_rate", 44100)
    styles = {}
    print(json.dumps({"ok": True, "ready": True}), flush=True)
    for line in sys.stdin:
        try:
            r = json.loads(line)
            v = r.get("voice") or "M1"
            if v not in styles:
                styles[v] = tts.get_voice_style(voice_name=v)
            wav = say(tts, r["text"], styles[v], r.get("lang") or "en", float(r.get("speed", 1.0)), int(r.get("steps", 8)))
            w = np.asarray(wav, dtype="float32").reshape(-1)
            sf.write(r["out"], w, sr, subtype="PCM_16")
            print(json.dumps({"ok": True, "secs": round(len(w) / sr, 2)}), flush=True)
        except Exception as e:  # one bad sentence mustn't stop the worker
            print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"[:300]}), flush=True)


if __name__ == "__main__":
    main()
