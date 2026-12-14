import os
import subprocess

import pytest
from fastapi.testclient import TestClient

from app import main
from app.transcriber import AudioDecodeError, Transcription


class FakeTranscriber:
    name = "fake"

    def __init__(self, fail_decode: bool = False):
        self.calls: list[tuple[bytes, str | None]] = []
        self.fail_decode = fail_decode

    def is_loaded(self) -> bool:
        return True

    def transcribe(self, audio: bytes, language: str | None) -> Transcription:
        self.calls.append((audio, language))
        if self.fail_decode:
            raise AudioDecodeError("bad")
        return Transcription("Καλημέρα σας", language or "el", 0.99, 1.5, 42, self.name, [])


@pytest.fixture
def fake():
    t = FakeTranscriber()
    main.app.dependency_overrides[main.get_transcriber] = lambda: t
    yield t
    main.app.dependency_overrides.clear()


@pytest.fixture
def client(fake):
    return TestClient(main.app)


def post(client, data=b"RIFFfake", language="el-GR"):
    return client.post("/api/stt", files={"audio": ("a.webm", data, "audio/webm")}, data={"language": language})


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok", "engine": "faster-whisper", "model": "fake", "loaded": True, "tts_voices": 0}


def test_transcribes_and_maps_bcp47_to_whisper_code(client, fake):
    r = post(client)
    assert r.status_code == 200
    body = r.json()
    assert body["text"] == "Καλημέρα σας"
    assert body["processing_ms"] == 42
    assert fake.calls == [(b"RIFFfake", "el")]


@pytest.mark.parametrize("tag,expected", [("el", "el"), ("EL_gr", "el"), ("en-US", "en"), ("auto", None), ("", "el")])  # empty field = default
def test_language_normalisation(client, fake, tag, expected):
    assert post(client, language=tag).status_code == 200
    assert fake.calls[-1][1] == expected


def test_rejects_unsupported_language(client, fake):
    r = post(client, language="fr-FR")
    assert r.status_code == 422
    assert fake.calls == []


def test_rejects_empty_upload(client):
    assert post(client, data=b"").status_code == 400


def test_rejects_oversized_upload(client, monkeypatch, fake):
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 10)
    assert post(client, data=b"x" * 11).status_code == 413
    assert fake.calls == []


def test_undecodable_audio_is_415(client):
    main.app.dependency_overrides[main.get_transcriber] = lambda: FakeTranscriber(fail_decode=True)
    assert post(client).status_code == 415


def test_cors_allows_the_dev_server_only(client):
    ok = client.options("/api/stt", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    bad = client.options("/api/stt", headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in bad.headers


@pytest.mark.integration
@pytest.mark.skipif(os.getenv("RUN_WHISPER_INTEGRATION") != "1", reason="set RUN_WHISPER_INTEGRATION=1")
def test_real_whisper_decodes_webm_from_memory(tmp_path):
    """Real model on a short English espeak-ng clip encoded as webm/opus (what browsers upload)."""
    wav, webm = tmp_path / "a.wav", tmp_path / "a.webm"
    subprocess.run(["espeak-ng", "-v", "en-us", "-w", str(wav), "hello world"], check=True,
                   env={**os.environ, "LC_ALL": "C.UTF-8"})
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "libopus", str(webm)], check=True)
    t = main.WhisperTranscriber(os.getenv("WHISPER_MODEL", "tiny"), download_root=os.getenv("WHISPER_MODEL_DIR"))
    result = t.transcribe(webm.read_bytes(), "en")
    assert "hello" in result.text.lower()
    with pytest.raises(AudioDecodeError):
        t.transcribe(b"definitely not audio", "en")


def test_startup_preload_runs_in_background(monkeypatch):
    loaded = []

    class Spy(main.WhisperTranscriber):
        def preload(self):
            loaded.append(self.name)

    monkeypatch.setenv("WHISPER_PRELOAD", "1")
    monkeypatch.setattr(main, "get_transcriber", lambda: Spy("spy"))
    with TestClient(main.app) as c:  # runs the lifespan
        assert c.get("/api/health").status_code in (200, 500)
    import time
    for _ in range(50):
        if loaded:
            break
        time.sleep(0.01)
    assert loaded == ["spy"]
