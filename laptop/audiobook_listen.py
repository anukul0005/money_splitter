"""Listen to every track of a recording and write each word heard with its
time - one JSON per track (0001.json, ...) - for audiobook_sync.py to match
to the book. Run by the laptop helper with VoiceStudio's Python (it has
faster-whisper):

    python audiobook_listen.py <folder of mp3s> <out folder> <model folder>

Tracks already done are skipped, so it can stop and start again. Prints
"track k/N secs" after each, for the helper's progress.
"""
import json
import os
import sys
import time

from faster_whisper import WhisperModel

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from audiobook_sync import tracks_in  # noqa: E402

src, out, model = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(out, exist_ok=True)
try:
    import psutil
    psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)   # the laptop stays usable meanwhile
except Exception:
    pass
if not os.path.exists(os.path.join(model, "model.bin")):
    from huggingface_hub import snapshot_download
    snapshot_download("Systran/faster-whisper-base.en", local_dir=model)   # ~145 MB, MIT licence
m = WhisperModel(model, device="cpu", compute_type="int8", cpu_threads=max(2, (os.cpu_count() or 4) - 2))
files = tracks_in(src)
for n, name in enumerate(files, 1):
    dst = os.path.join(out, f"{n:04d}.json")
    if os.path.exists(dst):
        print(f"track {n}/{len(files)} 0", flush=True)
        continue
    t = time.time()
    segs, info = m.transcribe(os.path.join(src, name), language="en", beam_size=1, word_timestamps=True,
                              vad_filter=True, condition_on_previous_text=False)
    words = [[w.word.strip(), round(w.start, 2), round(w.end, 2)] for s in segs for w in (s.words or [])]
    with open(dst + ".part", "w", encoding="utf-8") as f:
        json.dump({"file": name, "dur": round(info.duration, 2), "words": words}, f)
    os.replace(dst + ".part", dst)
    print(f"track {n}/{len(files)} {time.time() - t:.0f}", flush=True)
print("done", flush=True)
