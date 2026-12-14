"""Local neural text-to-speech with Piper (optional).

Voices are Piper .onnx files with their .onnx.json config in one folder. Each voice is
loaded on first use and kept in memory. Text is never logged or stored.

Licensing (see docs/DECISIONS.md D-16): piper-tts is GPL-3.0-or-later and is an OPTIONAL
dependency (`uv sync --extra tts`); each voice has its own licence (el_GR-joy-medium:
CC BY-NC 4.0, non-commercial; el_GR-rapunzelina-low: CC0 dataset).
"""

from __future__ import annotations

import io
import json
import logging
import threading
import time
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

log = logging.getLogger("tts")


@dataclass(frozen=True)
class VoiceInfo:
    id: str
    language: str  # BCP-47, e.g. "el-GR"
    quality: str


class Synthesizer(Protocol):
    def voices(self) -> list[VoiceInfo]: ...
    def synthesize(self, text: str, voice_id: str, rate: float) -> bytes: ...


def piper_available() -> bool:
    try:
        import piper_tts  # noqa: F401
    except ImportError:
        return False
    return True


class PiperSynthesizer:
    def __init__(self, folder: Path, preferred: str | None = None) -> None:
        self._folder = Path(folder)
        self._preferred = preferred
        self._loaded: dict[str, object] = {}
        self._lock = threading.Lock()

    def voices(self) -> list[VoiceInfo]:
        found = []
        for onnx in sorted(self._folder.glob("*.onnx")):
            cfg_path = onnx.with_name(onnx.name + ".json")
            if not cfg_path.exists():
                continue
            try:
                cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
                lang = cfg["language"]["code"].replace("_", "-")
            except (OSError, ValueError, KeyError):
                log.warning("ignoring voice with unreadable config: %s", cfg_path.name)
                continue
            found.append(VoiceInfo(onnx.stem, lang, cfg.get("audio", {}).get("quality", "")))
        # Preferred voice first, so it is the default for its language.
        return sorted(found, key=lambda v: v.id != self._preferred)

    def _voice(self, voice_id: str):
        from piper_tts import PiperVoice

        if voice_id not in self._loaded:
            started = time.perf_counter()
            self._loaded[voice_id] = PiperVoice.load(self._folder / f"{voice_id}.onnx")
            log.info("loaded piper voice %s in %.1f s", voice_id, time.perf_counter() - started)
        return self._loaded[voice_id]

    def synthesize(self, text: str, voice_id: str, rate: float) -> bytes:
        from piper_tts import SynthesisConfig

        with self._lock:  # one synthesis at a time keeps CPU use predictable
            voice = self._voice(voice_id)
            started = time.perf_counter()
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                voice.synthesize_wav(text, w, syn_config=SynthesisConfig(length_scale=1.0 / rate))
        log.info("synthesised %d chars in %d ms (voice=%s)", len(text), (time.perf_counter() - started) * 1000, voice_id)
        return buf.getvalue()
