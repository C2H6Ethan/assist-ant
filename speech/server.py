"""The speech container: turns a 16 kHz mono 16-bit WAV into text (faster-whisper, English model baked into the image).

POST /transcribe[?hint=words]  body: WAV  ->  {"text": "..."}
GET  /health                              ->  {"ok": true}

One recording at a time (a single-threaded server): the NAS has four small cores, and the core already refuses a second one.
Nothing is written to disk and nothing is logged about what was said.
"""
import io
import json
import os
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np
from faster_whisper import WhisperModel

MODEL = os.environ.get("SPEECH_MODEL", "base.en")
MAX_BYTES = 2 * 1024 * 1024
model = WhisperModel(MODEL, device="cpu", compute_type="int8", cpu_threads=int(os.environ.get("SPEECH_THREADS", "4")), download_root="/models")


def transcribe(wav_bytes: bytes, hint: str | None) -> str:
    with wave.open(io.BytesIO(wav_bytes)) as w:
        if (w.getnchannels(), w.getframerate(), w.getsampwidth()) != (1, 16000, 2):
            raise ValueError("format")
        audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    prompt = f"Voice commands: {hint}." if hint else None
    # The voice-activity filter keeps silence from turning into made-up words.
    segments, _ = model.transcribe(audio, language="en" if MODEL.endswith(".en") else None, beam_size=1, temperature=0.0, condition_on_previous_text=False, vad_filter=True, initial_prompt=prompt)
    return " ".join(s.text.strip() for s in segments).strip()


class Handler(BaseHTTPRequestHandler):
    def reply(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if urlparse(self.path).path == "/health":
            self.reply(200, {"ok": True})
        else:
            self.reply(404, {"error": "not found"})

    def do_POST(self) -> None:
        url = urlparse(self.path)
        try:
            length = int(self.headers.get("content-length", "0"))
        except ValueError:
            length = 0
        if url.path != "/transcribe" or length <= 0 or length > MAX_BYTES:
            return self.reply(400, {"error": "bad request"})
        hint = (parse_qs(url.query).get("hint") or [None])[0]
        try:
            self.reply(200, {"text": transcribe(self.rfile.read(length), hint)})
        except Exception:
            self.reply(400, {"error": "could not read the recording"})

    def log_message(self, *args) -> None:  # no access log: it would hold nothing useful, and never what was said
        pass


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
