"""Tests for the recording checks and the evaluation pipeline (no model, no microphone)."""

import math
import struct
import wave
from pathlib import Path

import threading
import time

from record_prompts import READY_BYTES, analyse_wav, problems, wait_for_audio
from run_whisper_eval import evaluate, summarise


def make_wav(path: Path, seconds: float, amplitude: float, rate: int = 16000) -> Path:
    n = int(seconds * rate)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(amplitude * 32767 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(n)))
    return path


def test_analyse_and_flag_silence(tmp_path):
    stats = analyse_wav(make_wav(tmp_path / "s.wav", 2.0, 0.0))
    assert stats == {"duration_s": 2.0, "rms": 0.0, "peak": 0.0}
    assert any("silent" in p for p in problems(stats))


def test_good_take_has_no_problems(tmp_path):
    stats = analyse_wav(make_wav(tmp_path / "ok.wav", 2.0, 0.2))
    assert abs(stats["rms"] - 0.2 / math.sqrt(2)) < 0.005
    assert problems(stats) == []


def test_flags_short_and_clipping(tmp_path):
    assert any("short" in p for p in problems(analyse_wav(make_wav(tmp_path / "a.wav", 0.3, 0.2))))
    assert any("clipping" in p for p in problems(analyse_wav(make_wav(tmp_path / "b.wav", 1.0, 1.0))))


def test_empty_wav(tmp_path):
    assert analyse_wav(make_wav(tmp_path / "e.wav", 0, 0.2))["duration_s"] == 0.0


class FakeResult:
    def __init__(self, text):
        self.text, self.audio_duration_s, self.processing_ms = text, 2.0, 500


class FakeTranscriber:
    def __init__(self, answers):
        self.answers, self.loaded, self.calls = answers, False, []

    def preload(self):
        self.loaded = True

    def transcribe(self, audio, language):
        assert self.loaded, "model must be loaded before timing utterances"
        self.calls.append(language)
        return FakeResult(self.answers.pop(0))


def test_evaluate_same_audio_every_model_and_summary(tmp_path):
    prompts = [
        {"id": "P01", "reference": "Καλημέρα σας."},
        {"id": "P02", "reference": "Χρειάζομαι βοήθεια."},
        {"id": "P03", "reference": "Δεν ηχογραφήθηκε."},
    ]
    for pid in ("P01", "P02"):
        make_wav(tmp_path / f"{pid}.wav", 1.0, 0.2)
    answers = {"small": ["καλημέρα σας", "Χρειάζομαι βοηθεια"], "big": ["Καλημέρα σας.", "Χρειάζομαι βοήθεια."]}
    made = {}

    def make(name):
        made[name] = FakeTranscriber(list(answers[name]))
        return made[name]

    meta = {"speaker": "S01", "condition": "quiet", "microphone": "webcam"}
    res = evaluate(["small", "big"], prompts, tmp_path, make, meta)
    assert [r["id"] for r in res["small"]] == ["P01", "P02"]  # P03 has no recording: skipped
    assert made["small"].calls == ["el", "el"]
    assert res["small"][1]["engine"] == "whisper-local:small"
    assert res["small"][0]["speaker_code"] == "S01"

    md = summarise(res, total_prompts=3)
    # small: one accent error in 4 words -> strict 25 %, relaxed 0 %; big: perfect
    assert "| small | 2/3 | 25.0% | 0.0% | 0.25 | 0.50 s |" in md
    assert "| big | 2/3 | 0.0% | 0.0% |" in md
    assert "small: 1 utterance(s) not perfect" in md and "hyp: Χρειάζομαι βοηθεια" in md
    assert "big: 0 utterance(s) not perfect" in md


def test_wait_for_audio_waits_for_data_not_just_the_header(tmp_path):
    f = tmp_path / "r.wav"
    f.write_bytes(b"\0" * 44)  # header only: device still waking up

    def later():
        time.sleep(0.15)
        f.write_bytes(b"\0" * READY_BYTES)

    threading.Thread(target=later).start()
    t0 = time.monotonic()
    assert wait_for_audio(f, timeout_s=2, poll_s=0.01)
    assert time.monotonic() - t0 >= 0.14


def test_wait_for_audio_gives_up_when_nothing_arrives(tmp_path):
    f = tmp_path / "r.wav"
    f.write_bytes(b"\0" * 44)
    assert not wait_for_audio(f, timeout_s=0.1, poll_s=0.01)
