"""Speech-to-text engines behind a small interface, so the API can be tested
without loading a model and other engines can be added for comparison."""

from __future__ import annotations

import io
import logging
import threading
import time
from dataclasses import dataclass, field
from typing import Protocol

log = logging.getLogger("stt")


class AudioDecodeError(ValueError):
    """The uploaded bytes could not be decoded as audio."""


@dataclass(frozen=True)
class Transcription:
    text: str
    language: str
    language_probability: float
    audio_duration_s: float
    processing_ms: int
    model: str
    segments: list[dict] = field(default_factory=list)


class Transcriber(Protocol):
    name: str

    def is_loaded(self) -> bool: ...

    def transcribe(self, audio: bytes, language: str | None) -> Transcription: ...


class WhisperTranscriber:
    """faster-whisper (CTranslate2). The model is loaded lazily on first use.

    Audio is decoded from memory (PyAV); nothing is written to disk.
    """

    def __init__(
        self,
        model: str,
        *,
        device: str = "cpu",
        compute_type: str = "int8",
        download_root: str | None = None,
        cpu_threads: int = 0,
        beam_size: int = 5,
    ) -> None:
        self.name = model
        self._device = device
        self._compute_type = compute_type
        self._download_root = download_root
        self._cpu_threads = cpu_threads
        self._beam_size = beam_size
        self._model = None
        self._load_lock = threading.Lock()
        # CTranslate2 already uses all cores; running two jobs at once only slows both.
        self._run_lock = threading.Lock()

    def is_loaded(self) -> bool:
        return self._model is not None

    def preload(self) -> None:
        try:
            self._get_model()
        except Exception:  # surfaced again, with details, on the first request
            log.exception("could not preload whisper model %s", self.name)

    def _get_model(self):
        with self._load_lock:
            if self._model is None:
                from faster_whisper import WhisperModel

                t = time.perf_counter()
                self._model = WhisperModel(
                    self.name,
                    device=self._device,
                    compute_type=self._compute_type,
                    download_root=self._download_root,
                    cpu_threads=self._cpu_threads,
                )
                log.info("loaded whisper model %s in %.1f s", self.name, time.perf_counter() - t)
            return self._model

    def transcribe(self, audio: bytes, language: str | None) -> Transcription:
        from faster_whisper.audio import decode_audio

        model = self._get_model()
        try:
            samples = decode_audio(io.BytesIO(audio), sampling_rate=16000)
        except Exception as exc:  # PyAV raises several types for bad input
            raise AudioDecodeError(str(exc)) from exc
        duration = len(samples) / 16000

        with self._run_lock:
            t = time.perf_counter()
            segments, info = model.transcribe(
                samples,
                language=language,
                beam_size=self._beam_size,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            segs = [
                {"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segments
            ]  # the generator does the actual work, so keep it inside the timer
            elapsed_ms = round((time.perf_counter() - t) * 1000)

        # Log durations only: never the transcript (privacy).
        log.info("transcribed %.1f s audio in %d ms (lang=%s)", duration, elapsed_ms, info.language)
        return Transcription(
            text=" ".join(s["text"] for s in segs).strip(),
            language=info.language,
            language_probability=round(info.language_probability, 3),
            audio_duration_s=round(duration, 2),
            processing_ms=elapsed_ms,
            model=self.name,
            segments=segs,
        )
