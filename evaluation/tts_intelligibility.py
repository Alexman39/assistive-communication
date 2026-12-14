"""Objective intelligibility check of Greek TTS voices (ASR-based proxy).

Each evaluation prompt is synthesised by every voice and transcribed by a Whisper model
(the "listener"); a lower WER means the speech is easier to recognise. This is a proxy for
intelligibility, NOT for naturalness or user preference: it complements, never replaces,
listening tests with users (docs/TEST_PROTOCOL.md).

    cd backend
    uv run --with piper-tts python ../evaluation/tts_intelligibility.py
    uv run --with piper-tts python ../evaluation/tts_intelligibility.py --listener small --samples 3

Voices: espeak-ng (the Linux system voice used by browsers via speech-dispatcher) and every
Piper voice file (*.onnx) found in --piper-dir.
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import shutil
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "backend"))

from wer import corpus  # noqa: E402

GAMES = Path("/run/media/alex/Games")


def wav_duration(data: bytes) -> float:
    with wave.open(io.BytesIO(data), "rb") as w:
        return w.getnframes() / w.getframerate()


def espeak_voice():
    if not shutil.which("espeak-ng"):
        return None

    def synth(text: str) -> bytes:
        with tempfile.NamedTemporaryFile(suffix=".wav") as f:
            subprocess.run(["espeak-ng", "-v", "el", "-w", f.name, text], check=True)
            return Path(f.name).read_bytes()

    return "espeak-ng (el)", synth


def piper_voices(folder: Path):
    try:
        from piper_tts import PiperVoice
    except ImportError:
        print("piper-tts not installed: run with `uv run --with piper-tts ...` to include Piper voices.")
        return []
    out = []
    for onnx in sorted(folder.glob("*.onnx")):
        voice = PiperVoice.load(onnx)

        def synth(text: str, voice=voice) -> bytes:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                voice.synthesize_wav(text, w)
            return buf.getvalue()

        out.append((f"piper {onnx.stem}", synth))
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--listener", default="large-v3-turbo", help="Whisper model used as the listener")
    ap.add_argument("--prompts", type=Path, default=HERE / "prompts_el.csv")
    ap.add_argument("--piper-dir", type=Path, default=GAMES / "piper-voices" if GAMES.is_dir() else HERE / "piper-voices")
    ap.add_argument("--model-dir", default=os.environ.get("WHISPER_MODEL_DIR") or (str(GAMES / "whisper-models") if GAMES.is_dir() else None))
    ap.add_argument("--samples", type=int, default=3, help="save this many WAVs per voice for listening")
    ap.add_argument("--out", type=Path, default=HERE / "results")
    args = ap.parse_args(argv)

    from app.transcriber import WhisperTranscriber

    with args.prompts.open(encoding="utf-8", newline="") as f:
        prompts = list(csv.DictReader(f))
    voices = [v for v in [espeak_voice(), *piper_voices(args.piper_dir)] if v]
    listener = WhisperTranscriber(args.listener, download_root=args.model_dir)
    listener.preload()

    sample_dir = args.out / "tts_samples"
    sample_dir.mkdir(parents=True, exist_ok=True)
    table = [
        f"| Voice | WER strict | WER relaxed | Synthesis real-time factor | Mean synthesis time |",
        "|---|---|---|---|---|",
    ]
    details = []
    for name, synth in voices:
        rows, synth_s, audio_s = [], 0.0, 0.0
        for i, p in enumerate(prompts):
            t0 = time.perf_counter()
            audio = synth(p["reference"])
            synth_s += time.perf_counter() - t0
            audio_s += wav_duration(audio)
            if i < args.samples:
                (sample_dir / f"{name.replace(' ', '_').replace('(', '').replace(')', '')}_{p['id']}.wav").write_bytes(audio)
            heard = listener.transcribe(audio, "el").text
            rows.append({"id": p["id"], "reference": p["reference"], "hypothesis": heard})
        rep = corpus(rows)
        table.append(
            f"| {name} | {rep['corpus']['strict']['wer']:.1%} | {rep['corpus']['relaxed']['wer']:.1%} | "
            f"{synth_s / audio_s:.3f} | {synth_s / len(prompts) * 1000:.0f} ms |"
        )
        details.append(f"\n### {name}\n")
        for it in rep["items"]:
            if it["strict"]["wer"] > 0:
                details.append(f"- {it['id']}: «{it['reference']}» → «{it['hypothesis']}»")
        print(table[-1], flush=True)

    report = (
        f"# TTS intelligibility (ASR proxy): listener Whisper {args.listener}, {len(prompts)} prompts\n\n"
        + "\n".join(table)
        + "\n\nLower WER = recognised more easily by the listener model. A proxy for intelligibility only; "
        "naturalness and user preference need listening tests. Synthesis RTF below 1 = faster than real time.\n"
        + "\n## Misrecognised prompts\n"
        + "\n".join(details)
        + "\n"
    )
    path = args.out / f"tts_intelligibility_{args.listener}.md"
    path.write_text(report, encoding="utf-8")
    print(f"\nSaved {path} and listening samples in {sample_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
