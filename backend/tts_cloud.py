"""Narrator voices from cloud services, each kept inside its free allowance
(tts.py uses these beside its own Kokoro voices).

A service's voices are offered only when its key is set in the environment:

    GOOGLE_TTS_API_KEY                          Google Cloud Text-to-Speech (or the
                                                receipts' GOOGLE_VISION_API_KEY, once its
                                                project has Text-to-Speech turned on)
    AZURE_SPEECH_KEY, AZURE_SPEECH_REGION       Azure AI Speech
    AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,   Amazon Polly
      AWS_REGION (default ap-south-1)
    SARVAM_API_KEY                              Sarvam AI (Bulbul)
    ELEVENLABS_API_KEY                          ElevenLabs

Every character sent is counted per allowance ("bucket") and stops at about
90% of what the service gives free - a month's worth, or for Sarvam the
sign-up credit - so it never bills. Past that (or if a service fails) the
sentence is read by one of the app's own voices instead (tts.py)."""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import hmac
import json
import os
import threading
import urllib.error
import urllib.request
from xml.sax.saxutils import escape

# bucket -> (what it's called, characters it may use, "month" or "total")
BUCKETS = {
    "google_hd":      ("Google HD", 900_000, "month"),        # Chirp 3 HD: 1M free a month
    "google_neural2": ("Google Neural2", 900_000, "month"),   # 1M free a month
    "google_wavenet": ("Google WaveNet", 3_600_000, "month"), # 4M free a month
    "azure":          ("Azure", 450_000, "month"),            # 0.5M neural free a month
    "polly":          ("Amazon Polly", 900_000, "month"),     # 1M neural a month, first months only
    "sarvam":         ("Sarvam", int(os.environ.get("SARVAM_FREE_CHARS", "30000")), "total"),   # sign-up credit
    "eleven":         ("ElevenLabs", 9_000, "month"),         # 10k a month, personal use
}

# id -> (label, provider, provider's voice, language code, gender, accent, book language, bucket)
# Book language "both": the voice reads English and Hindi.
VOICES = {
    "g-hd-hi-m":   ("Charon - Hindi HD", "google", "hi-IN-Chirp3-HD-Charon", "hi-IN", "male", "IN", "hi", "google_hd"),
    "g-hd-hi-m2":  ("Orus - Hindi HD", "google", "hi-IN-Chirp3-HD-Orus", "hi-IN", "male", "IN", "hi", "google_hd"),
    "g-hd-hi-f":   ("Kore - Hindi HD", "google", "hi-IN-Chirp3-HD-Kore", "hi-IN", "female", "IN", "hi", "google_hd"),
    "g-hd-hi-f2":  ("Aoede - Hindi HD", "google", "hi-IN-Chirp3-HD-Aoede", "hi-IN", "female", "IN", "hi", "google_hd"),
    "g-hd-en-m":   ("Charon - HD", "google", "en-US-Chirp3-HD-Charon", "en-US", "male", "US", "en", "google_hd"),
    "g-hd-gb-m":   ("Algieba - HD", "google", "en-GB-Chirp3-HD-Algieba", "en-GB", "male", "UK", "en", "google_hd"),
    "g-hd-en-f":   ("Aoede - HD", "google", "en-US-Chirp3-HD-Aoede", "en-US", "female", "US", "en", "google_hd"),
    "g-n2-hi-m":   ("Hindi male (Neural2)", "google", "hi-IN-Neural2-B", "hi-IN", "male", "IN", "hi", "google_neural2"),
    "g-n2-hi-f":   ("Hindi female (Neural2)", "google", "hi-IN-Neural2-A", "hi-IN", "female", "IN", "hi", "google_neural2"),
    "g-n2-gb-m":   ("British male (Neural2)", "google", "en-GB-Neural2-B", "en-GB", "male", "UK", "en", "google_neural2"),
    "g-wn-hi-m":   ("Hindi male (WaveNet)", "google", "hi-IN-Wavenet-C", "hi-IN", "male", "IN", "hi", "google_wavenet"),
    "g-wn-hi-f":   ("Hindi female (WaveNet)", "google", "hi-IN-Wavenet-D", "hi-IN", "female", "IN", "hi", "google_wavenet"),
    "g-wn-en-m":   ("American male (WaveNet)", "google", "en-US-Wavenet-D", "en-US", "male", "US", "en", "google_wavenet"),
    "az-hi-m":     ("Madhur - Hindi", "azure", "hi-IN-MadhurNeural", "hi-IN", "male", "IN", "hi", "azure"),
    "az-hi-f":     ("Swara - Hindi", "azure", "hi-IN-SwaraNeural", "hi-IN", "female", "IN", "hi", "azure"),
    "az-en-m":     ("Andrew", "azure", "en-US-AndrewNeural", "en-US", "male", "US", "en", "azure"),
    "az-gb-m":     ("Ryan", "azure", "en-GB-RyanNeural", "en-GB", "male", "UK", "en", "azure"),
    "az-en-f":     ("Ava", "azure", "en-US-AvaNeural", "en-US", "female", "US", "en", "azure"),
    "pl-hi-f":     ("Kajal - Hindi", "polly", "Kajal", "hi-IN", "female", "IN", "hi", "polly"),
    "pl-gb-m":     ("Arthur", "polly", "Arthur", "en-GB", "male", "UK", "en", "polly"),
    "pl-en-m":     ("Matthew", "polly", "Matthew", "en-US", "male", "US", "en", "polly"),
    "sv-hi-m":     ("Shubh - Hindi", "sarvam", "shubh", "hi-IN", "male", "IN", "hi", "sarvam"),
    "sv-hi-m2":    ("Aditya - Hindi", "sarvam", "aditya", "hi-IN", "male", "IN", "hi", "sarvam"),
    "sv-hi-f":     ("Ritu - Hindi", "sarvam", "ritu", "hi-IN", "female", "IN", "hi", "sarvam"),
    "sv-hi-f2":    ("Priya - Hindi", "sarvam", "priya", "hi-IN", "female", "IN", "hi", "sarvam"),
    "el-m":        ("Brian", "eleven", "nPczCjzI2devNBz1zQrb", "", "male", "US", "both", "eleven"),
    "el-gb-m":     ("George", "eleven", "JBFqnCBsd6RMkjVDRZzb", "", "male", "UK", "both", "eleven"),
    "el-f":        ("Rachel", "eleven", "21m00Tcm4TlvDq8ikWAM", "", "female", "US", "both", "eleven"),
}
PROVIDER_NAME = {"google": "Google", "azure": "Azure", "polly": "Amazon", "sarvam": "Sarvam", "eleven": "ElevenLabs"}


class CloudError(Exception):
    """This sentence can't come from the service (allowance used, key wrong, service down)."""


def _google_key() -> str:
    return os.environ.get("GOOGLE_TTS_API_KEY") or os.environ.get("GOOGLE_VISION_API_KEY") or ""


def configured(provider: str) -> bool:
    e = os.environ.get
    return {
        "google": bool(_google_key()),
        "azure": bool(e("AZURE_SPEECH_KEY") and e("AZURE_SPEECH_REGION")),
        "polly": bool(e("AWS_ACCESS_KEY_ID") and e("AWS_SECRET_ACCESS_KEY")),
        "sarvam": bool(e("SARVAM_API_KEY")),
        "eleven": bool(e("ELEVENLABS_API_KEY")),
    }[provider]


# ------------------------------------------------------------ allowances

_ulock = threading.Lock()
_usage_file: str | None = None


def _load() -> dict:
    try:
        with open(_usage_file) as f:
            u = json.load(f)
    except (OSError, ValueError, TypeError):
        u = {}
    month = dt.date.today().strftime("%Y-%m")
    if u.get("month") != month:
        u = {"month": month, "counts": {}, "total": u.get("total", {})}
    return u


def _save(u: dict) -> None:
    tmp = _usage_file + ".part"
    with open(tmp, "w") as f:
        json.dump(u, f)
    os.replace(tmp, _usage_file)


def init(data_dir: str) -> None:
    global _usage_file
    os.makedirs(data_dir, exist_ok=True)
    _usage_file = os.path.join(data_dir, "cloud_usage.json")


def used(bucket: str) -> int:
    with _ulock:
        u = _load()
    return (u["total"] if BUCKETS[bucket][2] == "total" else u["counts"]).get(bucket, 0)


def left(bucket: str) -> int:
    return max(0, BUCKETS[bucket][1] - used(bucket))


def _take(bucket: str, n: int) -> None:
    """Count n characters against the allowance - or refuse if they'd pass it."""
    with _ulock:
        u = _load()
        per = BUCKETS[bucket][2]
        book = u["total"] if per == "total" else u["counts"]
        if book.get(bucket, 0) + n > BUCKETS[bucket][1]:
            raise CloudError(f"the free {BUCKETS[bucket][0]} allowance is used up"
                             + (" for this month" if per == "month" else ""))
        book[bucket] = book.get(bucket, 0) + n
        u["total"].setdefault(bucket, 0)
        if per != "total":
            u["total"][bucket] += n
        _save(u)


def _give_back(bucket: str, n: int) -> None:
    with _ulock:
        u = _load()
        book = u["total"] if BUCKETS[bucket][2] == "total" else u["counts"]
        book[bucket] = max(0, book.get(bucket, 0) - n)
        if BUCKETS[bucket][2] != "total":
            u["total"][bucket] = max(0, u["total"].get(bucket, 0) - n)
        _save(u)


# ------------------------------------------------------------ the services

def _post(url: str, body: bytes, headers: dict, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, data=body, headers={"User-Agent": "settle-books/1.0", **headers}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        detail = e.read()[:300].decode("utf-8", "replace")
        raise CloudError(f"the service said {e.code}: {detail}")
    except (urllib.error.URLError, TimeoutError) as e:
        raise CloudError(f"the service couldn't be reached ({e})")


def _google(text: str, name: str, lang: str) -> bytes:
    body = json.dumps({"input": {"text": text}, "voice": {"languageCode": lang, "name": name},
                       "audioConfig": {"audioEncoding": "MP3"}}).encode()
    out = json.loads(_post("https://texttospeech.googleapis.com/v1/text:synthesize?key="
                           + _google_key(), body, {"Content-Type": "application/json"}))
    return base64.b64decode(out["audioContent"])


def _azure(text: str, name: str, lang: str) -> bytes:
    ssml = (f"<speak version='1.0' xml:lang='{lang}'><voice name='{name}'>{escape(text)}</voice></speak>").encode()
    region = os.environ["AZURE_SPEECH_REGION"]
    return _post(f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1", ssml, {
        "Ocp-Apim-Subscription-Key": os.environ["AZURE_SPEECH_KEY"],
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
    })


def _polly(text: str, name: str, lang: str) -> bytes:
    """Amazon Polly with a hand-made AWS Signature v4 (no boto3)."""
    region = os.environ.get("AWS_REGION") or "ap-south-1"
    host = f"polly.{region}.amazonaws.com"
    body = json.dumps({"Text": text, "OutputFormat": "mp3", "VoiceId": name, "Engine": "neural",
                       "LanguageCode": lang}).encode()
    now = dt.datetime.now(dt.timezone.utc)
    amz, day = now.strftime("%Y%m%dT%H%M%SZ"), now.strftime("%Y%m%d")
    canon = "\n".join(["POST", "/v1/speech", "", "content-type:application/json", f"host:{host}",
                       f"x-amz-date:{amz}", "", "content-type;host;x-amz-date", hashlib.sha256(body).hexdigest()])
    scope = f"{day}/{region}/polly/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz, scope, hashlib.sha256(canon.encode()).hexdigest()])
    k = ("AWS4" + os.environ["AWS_SECRET_ACCESS_KEY"]).encode()
    for part in (day, region, "polly", "aws4_request"):
        k = hmac.new(k, part.encode(), hashlib.sha256).digest()
    sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
    return _post(f"https://{host}/v1/speech", body, {
        "Content-Type": "application/json", "X-Amz-Date": amz,
        "Authorization": f"AWS4-HMAC-SHA256 Credential={os.environ['AWS_ACCESS_KEY_ID']}/{scope}, "
                         f"SignedHeaders=content-type;host;x-amz-date, Signature={sig}",
    })


def _sarvam(text: str, name: str, lang: str) -> bytes:
    body = json.dumps({"text": text, "language_code": lang, "speaker": name, "model": "bulbul:v3",
                       "output_audio_codec": "mp3", "speech_sample_rate": 24000}).encode()
    out = json.loads(_post("https://api.sarvam.ai/text-to-speech", body, {
        "Content-Type": "application/json", "api-subscription-key": os.environ["SARVAM_API_KEY"]}))
    return b"".join(base64.b64decode(a) for a in out.get("audios") or [])


def _eleven(text: str, name: str, lang: str) -> bytes:
    body = json.dumps({"text": text, "model_id": "eleven_multilingual_v2"}).encode()
    return _post(f"https://api.elevenlabs.io/v1/text-to-speech/{name}?output_format=mp3_44100_64", body, {
        "Content-Type": "application/json", "xi-api-key": os.environ["ELEVENLABS_API_KEY"]})


_CALL = {"google": _google, "azure": _azure, "polly": _polly, "sarvam": _sarvam, "eleven": _eleven}


def make(voice: str, text: str) -> bytes:
    """MP3 of `text` in cloud voice `voice`, counted against its allowance."""
    _, provider, name, lang, _, _, _, bucket = VOICES[voice]
    if not configured(provider):
        raise CloudError(f"{PROVIDER_NAME[provider]} isn't set up on the server")
    _take(bucket, len(text))
    try:
        audio = _CALL[provider](text, name, lang)
    except Exception:
        _give_back(bucket, len(text))      # nothing was made, so nothing was used
        raise
    if not audio:
        raise CloudError("the service sent no audio")
    return audio
