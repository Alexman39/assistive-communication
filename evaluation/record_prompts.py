"""Record the evaluation prompts once, so every STT engine/model is scored on the SAME audio.

Each prompt is shown, you press Enter to start and Enter to stop. Every take is checked
for silence and length before moving on (lesson from TEST_RESULTS Run 4), and can be
played back or redone. Recordings are 16 kHz mono WAV (Whisper's native rate).

    python record_prompts.py --speaker S01                 # all prompts, resumes where you left off
    python record_prompts.py --speaker S01 --only P03,P07  # redo specific prompts
    python record_prompts.py --list-mics                   # PipeWire microphone names for --target

Privacy: speakers are identified by CODE only (S01…), never by name. Recordings contain a
voice, i.e. personal data: they are kept out of git (.gitignore) and must be covered by the
speaker's consent (docs/TEST_PROTOCOL.md §0). Delete them when the study no longer needs them.

Linux/PipeWire only (uses pw-record / pw-play).
"""

from __future__ import annotations

import argparse
import array
import csv
import datetime as dt
import json
import shutil
import signal
import subprocess
import sys
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
SILENCE_RMS = 0.01  # same threshold as the app's microphone check (frontend/src/speech/recorder.ts)
MIN_SECONDS = 0.8


def analyse_wav(path: Path) -> dict:
    """Duration and level of a 16-bit PCM WAV. Levels are RMS/peak in 0..1."""
    with wave.open(str(path), "rb") as w:
        if w.getsampwidth() != 2:
            raise ValueError(f"{path.name}: expected 16-bit PCM")
        frames = w.readframes(w.getnframes())
        rate, channels = w.getframerate(), w.getnchannels()
    samples = array.array("h", frames)
    if sys.byteorder == "big":
        samples.byteswap()
    n = len(samples)
    duration = n / channels / rate if rate else 0.0
    if n == 0:
        return {"duration_s": 0.0, "rms": 0.0, "peak": 0.0}
    rms = (sum(s * s for s in samples) / n) ** 0.5 / 32768
    peak = max(abs(s) for s in samples) / 32768
    return {"duration_s": round(duration, 2), "rms": round(rms, 4), "peak": round(peak, 4)}


def problems(stats: dict) -> list[str]:
    out = []
    if stats["duration_s"] < MIN_SECONDS:
        out.append(f"very short ({stats['duration_s']} s)")
    if stats["rms"] < SILENCE_RMS:
        out.append(f"almost silent (level {stats['rms']}); check the microphone")
    if stats["peak"] >= 0.99:
        out.append("clipping (too loud); move back from the mic or lower the input gain")
    return out


def load_prompts(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def list_mics() -> None:
    out = subprocess.run(["pactl", "list", "sources", "short"], capture_output=True, text=True, check=False).stdout
    default = subprocess.run(["pactl", "get-default-source"], capture_output=True, text=True, check=False).stdout.strip()
    for line in out.splitlines():
        name = line.split("\t")[1] if "\t" in line else line
        if ".monitor" in name:
            continue
        print(("* " if name == default else "  ") + name)
    print("\n* = system default. Pass a name with --target to record from another microphone.")


WAV_HEADER_BYTES = 44
READY_BYTES = WAV_HEADER_BYTES + 3200  # 0.1 s of 16 kHz s16 mono actually written


def wait_for_audio(path: Path, timeout_s: float = 3.0, poll_s: float = 0.02) -> bool:
    """True once audio data is being written. Idle (suspended) devices can take a moment to
    wake up; telling the speaker to start before that would cut off the first words."""
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if path.exists() and path.stat().st_size >= READY_BYTES:
            return True
        time.sleep(poll_s)
    return False


def record_one(path: Path, target: str | None) -> bool:
    """Records until Enter. Returns False if the microphone delivered no audio at all."""
    cmd = ["pw-record", "--rate", "16000", "--channels", "1", "--format", "s16"]
    if target:
        cmd += ["--target", target]
    path.unlink(missing_ok=True)
    proc = subprocess.Popen([*cmd, str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        print("   (opening the microphone…)", end="\r", flush=True)
        if not wait_for_audio(path):
            print("   ⚠ No sound is arriving from the microphone. Check that it is connected and not muted,")
            print("     or choose another one with --target (see --list-mics).")
            return False
        input("   ● Recording: speak now. Press Enter to stop ")
        return True
    finally:
        proc.send_signal(signal.SIGINT)  # lets pw-record finalise the WAV header
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--speaker", help="anonymous speaker code, e.g. S01")
    ap.add_argument("--condition", default="quiet", help="recording condition label (default: quiet)")
    ap.add_argument("--target", help="PipeWire source name (default: system default microphone)")
    ap.add_argument("--only", help="comma-separated prompt ids to (re)record, e.g. P03,P07")
    ap.add_argument("--prompts", type=Path, default=HERE / "prompts_el.csv")
    ap.add_argument("--out", type=Path, default=HERE / "recordings")
    ap.add_argument("--list-mics", action="store_true")
    args = ap.parse_args(argv)

    if args.list_mics:
        list_mics()
        return 0
    if not args.speaker:
        ap.error("--speaker is required (an anonymous code such as S01)")
    for tool in ("pw-record", "pw-play"):
        if not shutil.which(tool):
            print(f"{tool} not found (PipeWire tools are required).", file=sys.stderr)
            return 2

    prompts = load_prompts(args.prompts)
    only = {p.strip() for p in args.only.split(",")} if args.only else None
    if only:
        unknown = only - {p["id"] for p in prompts}
        if unknown:
            ap.error(f"unknown prompt id(s): {', '.join(sorted(unknown))}")
    folder = args.out / args.speaker / args.condition
    folder.mkdir(parents=True, exist_ok=True)

    meta_path = folder / "session.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    meta.update(
        {
            "speaker": args.speaker,
            "condition": args.condition,
            "microphone": args.target or "system default",
            "prompts_file": args.prompts.name,
            "updated": dt.datetime.now().isoformat(timespec="seconds"),
            "format": "WAV 16 kHz mono s16",
        }
    )
    meta.setdefault("takes", {})

    print(f"Speaker {args.speaker}, condition '{args.condition}', microphone: {meta['microphone']}")
    print("Read each sentence naturally, at your normal pace. Ctrl+C quits; finished prompts are kept.\n")
    todo = [p for p in prompts if (only is None or p["id"] in only)]
    try:
        for i, p in enumerate(todo, 1):
            wav = folder / f"{p['id']}.wav"
            if only is None and wav.exists():
                print(f"[{i}/{len(todo)}] {p['id']} already recorded, skipping")
                continue
            while True:
                print(f"[{i}/{len(todo)}] {p['id']} ({p.get('category', '')})\n\n      «{p['reference']}»\n")
                input("   Press Enter to start recording ")
                if not record_one(wav, args.target):
                    if input("   Enter = try again · q = quit: ").strip().lower() == "q":
                        raise KeyboardInterrupt
                    continue
                stats = analyse_wav(wav)
                issues = problems(stats)
                print(f"   {stats['duration_s']} s, level {stats['rms']}, peak {stats['peak']}")
                for issue in issues:
                    print(f"   ⚠ {issue}")
                choice = input("   Enter = keep and continue · r = redo · p = play back: ").strip().lower()
                while choice == "p":
                    subprocess.run(["pw-play", str(wav)], check=False)
                    choice = input("   Enter = keep · r = redo · p = play again: ").strip().lower()
                if choice != "r":
                    meta["takes"][p["id"]] = {**stats, "warnings": issues}
                    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
                    print()
                    break
    except (KeyboardInterrupt, EOFError):
        print("\nStopped. Run the same command again to continue where you left off.")
    done = sum(1 for p in prompts if (folder / f"{p['id']}.wav").exists())
    print(f"\n{done}/{len(prompts)} prompts recorded in {folder}")
    if done:
        print(f"Next: cd ../backend && uv run python ../evaluation/run_whisper_eval.py --speaker {args.speaker}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
