"""Local speech API.

Run:  uv run uvicorn app.main:app --port 8000
Config (environment variables):
  WHISPER_MODEL        model name, default "small" (tiny, base, small, medium, large-v3, large-v3-turbo)
  WHISPER_MODEL_DIR    where models are downloaded/cached (default: Hugging Face cache)
  WHISPER_DEVICE       cpu (default) or cuda
  WHISPER_COMPUTE      int8 (default), float16, float32
  WHISPER_CPU_THREADS  0 = library default
  WHISPER_PRELOAD      1 (default) loads the model in the background at startup; 0 = on first request
  MAX_UPLOAD_MB        default 25
  ALLOWED_ORIGINS      comma-separated CORS origins (default: local Vite dev/preview)
"""

from __future__ import annotations

import logging
import os
import threading
from contextlib import asynccontextmanager
from functools import lru_cache

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

from .transcriber import AudioDecodeError, Transcriber, WhisperTranscriber

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")

# Languages Whisper supports and the UI offers. Extend deliberately, not by accident.
SUPPORTED_LANGUAGES = {"el", "en"}
MAX_UPLOAD_BYTES = int(float(os.getenv("MAX_UPLOAD_MB", "25")) * 1024 * 1024)

@asynccontextmanager
async def lifespan(_: FastAPI):
    if os.getenv("WHISPER_PRELOAD", "1") == "1":
        # Background thread: the API (and /api/health, which reports "loaded") answers immediately.
        transcriber = get_transcriber()
        if isinstance(transcriber, WhisperTranscriber):
            threading.Thread(target=transcriber.preload, name="whisper-preload", daemon=True).start()
    yield


app = FastAPI(title="Assistive Communication — local speech API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv(
        "ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173"
    ).split(","),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def get_transcriber() -> Transcriber:
    return WhisperTranscriber(
        os.getenv("WHISPER_MODEL", "small"),
        device=os.getenv("WHISPER_DEVICE", "cpu"),
        compute_type=os.getenv("WHISPER_COMPUTE", "int8"),
        download_root=os.getenv("WHISPER_MODEL_DIR") or None,
        cpu_threads=int(os.getenv("WHISPER_CPU_THREADS", "0")),
    )


def normalise_language(tag: str) -> str | None:
    """'el-GR' -> 'el'; 'auto' or '' -> None (Whisper detects the language)."""
    tag = tag.strip().lower().replace("_", "-")
    if tag in ("", "auto"):
        return None
    primary = tag.split("-")[0]
    if primary not in SUPPORTED_LANGUAGES:
        raise HTTPException(422, f"Unsupported language '{tag}'. Supported: {sorted(SUPPORTED_LANGUAGES)} or 'auto'.")
    return primary


@app.get("/api/health")
def health(transcriber: Transcriber = Depends(get_transcriber)) -> dict:
    return {"status": "ok", "engine": "faster-whisper", "model": transcriber.name, "loaded": transcriber.is_loaded()}


@app.post("/api/stt")
async def speech_to_text(
    audio: UploadFile = File(..., description="Recorded audio (webm/ogg/mp4/wav)"),
    language: str = Form("el"),
    transcriber: Transcriber = Depends(get_transcriber),
) -> dict:
    lang = normalise_language(language)
    data = await audio.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"Audio larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    if not data:
        raise HTTPException(400, "Empty audio upload.")
    try:
        result = await run_in_threadpool(transcriber.transcribe, data, lang)
    except AudioDecodeError:
        raise HTTPException(415, "The upload could not be decoded as audio.") from None
    finally:
        del data  # do not keep audio around longer than the request
    return {
        "text": result.text,
        "language": result.language,
        "language_probability": result.language_probability,
        "audio_duration_s": result.audio_duration_s,
        "processing_ms": result.processing_ms,
        "model": result.model,
        "engine": "faster-whisper",
        "segments": result.segments,
    }
