"""Text-to-speech endpoints, with a fake synthesizer (no Piper needed)."""

import io
import json
import wave

import pytest
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app, get_synthesizer
from app.synthesizer import PiperSynthesizer, VoiceInfo


def tiny_wav() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(22050)
        w.writeframes(b"\0\0" * 2205)
    return buf.getvalue()


class FakeSynth:
    def __init__(self, voices=None):
        self._voices = voices if voices is not None else [VoiceInfo("el_GR-joy-medium", "el-GR", "medium")]
        self.calls = []

    def voices(self):
        return self._voices

    def synthesize(self, text, voice_id, rate):
        self.calls.append((text, voice_id, rate))
        return tiny_wav()


@pytest.fixture
def synth():
    fake = FakeSynth()
    app.dependency_overrides[get_synthesizer] = lambda: fake
    yield fake
    app.dependency_overrides.pop(get_synthesizer, None)


client = TestClient(app)


def test_lists_voices_with_language(synth):
    r = client.get("/api/tts/voices")
    assert r.status_code == 200
    assert r.json() == {"voices": [{"id": "el_GR-joy-medium", "language": "el-GR", "quality": "medium"}]}


def test_synthesises_wav_for_the_language_default_voice(synth):
    r = client.post("/api/tts", json={"text": "Καλημέρα σας", "language": "el-GR"})
    assert r.status_code == 200
    assert r.headers["content-type"] == "audio/wav"
    assert r.headers["cache-control"] == "no-store"
    assert r.content[:4] == b"RIFF"
    assert synth.calls == [("Καλημέρα σας", "el_GR-joy-medium", 1.0)]


def test_rate_is_clamped(synth):
    client.post("/api/tts", json={"text": "α", "language": "el", "rate": 9})
    client.post("/api/tts", json={"text": "α", "language": "el", "rate": 0.1})
    assert [c[2] for c in synth.calls] == [2.0, 0.5]


def test_explicit_voice_and_unknown_voice(synth):
    assert client.post("/api/tts", json={"text": "α", "voice": "el_GR-joy-medium"}).status_code == 200
    assert client.post("/api/tts", json={"text": "α", "voice": "nope"}).status_code == 404


def test_no_voice_for_language_is_404(synth):
    r = client.post("/api/tts", json={"text": "Hello", "language": "en-US"})
    assert r.status_code == 404


@pytest.mark.parametrize("text,status", [("", 400), ("   ", 400), ("α" * 3001, 413)])
def test_rejects_empty_and_oversized_text(synth, text, status):
    assert client.post("/api/tts", json={"text": text, "language": "el"}).status_code == status
    assert synth.calls == []


def test_unavailable_when_piper_missing():
    app.dependency_overrides[get_synthesizer] = lambda: None
    try:
        assert client.get("/api/tts/voices").json() == {"voices": []}
        assert client.post("/api/tts", json={"text": "α", "language": "el"}).status_code == 503
    finally:
        app.dependency_overrides.pop(get_synthesizer, None)


def test_health_reports_tts_voices(synth):
    assert client.get("/api/health").json()["tts_voices"] == 1


def test_synthesizer_discovers_voice_files(tmp_path):
    (tmp_path / "el_GR-joy-medium.onnx").write_bytes(b"")
    (tmp_path / "el_GR-joy-medium.onnx.json").write_text(
        json.dumps({"language": {"code": "el_GR"}, "audio": {"quality": "medium"}}), encoding="utf-8"
    )
    (tmp_path / "orphan.onnx").write_bytes(b"")  # no config: ignored
    s = PiperSynthesizer(tmp_path)
    assert s.voices() == [VoiceInfo("el_GR-joy-medium", "el-GR", "medium")]


def test_synthesizer_preferred_voice_first(tmp_path):
    for name, q in (("el_GR-a-low", "low"), ("el_GR-joy-medium", "medium")):
        (tmp_path / f"{name}.onnx").write_bytes(b"")
        (tmp_path / f"{name}.onnx.json").write_text(json.dumps({"language": {"code": "el_GR"}, "audio": {"quality": q}}))
    s = PiperSynthesizer(tmp_path, preferred="el_GR-joy-medium")
    assert s.voices()[0].id == "el_GR-joy-medium"


@pytest.mark.integration
@pytest.mark.skipif(
    not __import__("os").environ.get("RUN_PIPER_INTEGRATION"), reason="set RUN_PIPER_INTEGRATION=1 and PIPER_TEST_VOICE_DIR"
)
def test_real_piper_greek_voice():
    import os

    s = PiperSynthesizer(Path(os.environ["PIPER_TEST_VOICE_DIR"]), preferred="el_GR-joy-medium")
    voice = s.voices()[0]
    assert voice.language == "el-GR"
    normal = s.synthesize("Καλημέρα σας, τι κάνετε;", voice.id, 1.0)
    fast = s.synthesize("Καλημέρα σας, τι κάνετε;", voice.id, 2.0)
    dur = lambda b: (lambda w: w.getnframes() / w.getframerate())(wave.open(io.BytesIO(b)))  # noqa: E731
    assert 0.8 < dur(normal) < 5
    assert dur(fast) < dur(normal) * 0.7  # rate is honoured


def test_greek_text_is_normalised_before_synthesis(synth):
    client.post("/api/tts", json={"text": "Στις 5:30 μ.μ. πλήρωσα 3,50 €", "language": "el-GR"})
    assert synth.calls[-1][0] == "Στις πέντε και μισή το απόγευμα πλήρωσα τρία ευρώ και πενήντα λεπτά"


def test_non_greek_voice_text_is_not_greek_normalised():
    fake = FakeSynth([VoiceInfo("en_US-test", "en-US", "medium")])
    app.dependency_overrides[get_synthesizer] = lambda: fake
    try:
        client.post("/api/tts", json={"text": "At 5:30", "language": "en-US"})
        assert fake.calls[-1][0] == "At 5:30"
    finally:
        app.dependency_overrides.pop(get_synthesizer, None)
