"""Score Whisper models on recorded prompts (same audio for every model).

Uses the backend's own WhisperTranscriber, so decoding and decoding options (beam 5, VAD,
language el) are exactly those the app uses. Run from the backend environment:

    cd backend
    uv run python ../evaluation/run_whisper_eval.py --speaker S01
    uv run python ../evaluation/run_whisper_eval.py --speaker S01 --models small,large-v3-turbo,medium

Writes, per model, results/<speaker>_<condition>_<model>.csv (results_template.csv columns) and
a Markdown summary with strict/relaxed WER, speed (real-time factor) and every utterance
that was not recognised perfectly, for the dissertation's error analysis.

Results contain only the recognised text and timings (no audio).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import platform
import sys
import time
from pathlib import Path
from typing import Callable, Protocol

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "backend"))

from wer import corpus  # noqa: E402

TEMPLATE_COLUMNS = [
    "id", "reference", "hypothesis", "engine", "browser", "device",
    "microphone", "condition", "speaker_code", "latency_ms", "notes",
]  # fmt: skip


class Result(Protocol):
    text: str
    audio_duration_s: float
    processing_ms: int


class TranscriberLike(Protocol):
    def preload(self) -> None: ...
    def transcribe(self, audio: bytes, language: str | None) -> Result: ...


def default_factory(model_dir: str | None) -> Callable[[str], TranscriberLike]:
    from app.transcriber import WhisperTranscriber

    return lambda name: WhisperTranscriber(name, download_root=model_dir)


def evaluate(
    models: list[str],
    prompts: list[dict[str, str]],
    folder: Path,
    make: Callable[[str], TranscriberLike],
    meta: dict,
    language: str = "el",
) -> dict[str, list[dict[str, str]]]:
    """Returns rows (template columns) per model. Prompts without a recording are skipped."""
    available = [p for p in prompts if (folder / f"{p['id']}.wav").exists()]
    out: dict[str, list[dict[str, str]]] = {}
    for name in models:
        t = make(name)
        started = time.perf_counter()
        t.preload()  # exclude model loading from per-utterance timings
        print(f"{name}: loaded in {time.perf_counter() - started:.1f} s; transcribing {len(available)} recordings")
        rows = []
        for p in available:
            r = t.transcribe((folder / f"{p['id']}.wav").read_bytes(), language)
            rows.append(
                {
                    "id": p["id"],
                    "reference": p["reference"],
                    "hypothesis": r.text,
                    "engine": f"whisper-local:{name}",
                    "browser": "n/a (offline replay of recordings)",
                    "device": f"{platform.system()} {platform.machine()}, {os.cpu_count()} threads, CPU int8",
                    "microphone": meta.get("microphone", ""),
                    "condition": meta.get("condition", ""),
                    "speaker_code": meta.get("speaker", ""),
                    "latency_ms": str(r.processing_ms),
                    "notes": f"audio {r.audio_duration_s:.2f} s",
                }
            )
            print(f"  {p['id']}: {r.text}")
        out[name] = rows
    return out


def summarise(results: dict[str, list[dict[str, str]]], total_prompts: int) -> str:
    lines = [
        "| Model | Utterances | WER strict | WER relaxed (no accents) | Real-time factor | Mean time per utterance |",
        "|---|---|---|---|---|---|",
    ]
    errors: list[str] = []
    for name, rows in results.items():
        if not rows:
            continue
        rep = corpus(rows)
        audio = sum(float(r["notes"].split()[1]) for r in rows)
        proc = sum(int(r["latency_ms"]) for r in rows) / 1000
        lines.append(
            f"| {name} | {len(rows)}/{total_prompts} | {rep['corpus']['strict']['wer']:.1%} | "
            f"{rep['corpus']['relaxed']['wer']:.1%} | {proc / audio:.2f} | {proc / len(rows):.2f} s |"
        )
        wrong = [i for i in rep["items"] if i["strict"]["wer"] > 0]
        errors.append(f"\n### {name}: {len(wrong)} utterance(s) not perfect (strict)\n")
        for i in wrong:
            errors.append(
                f"- **{i['id']}** (WER {i['strict']['wer']:.0%}, relaxed {i['relaxed']['wer']:.0%})  \n"
                f"  ref: {i['reference']}  \n  hyp: {i['hypothesis']}"
            )
    notes = (
        "\nWER = (S+D+I)/N over all reference words. Strict keeps accents; relaxed ignores them. "
        "Real-time factor = processing time / audio length (below 1 = faster than real time). "
        "Model loading excluded. One speaker and one condition: report as such, not as general accuracy."
    )
    return "\n".join(lines) + "\n" + notes + "\n" + "\n".join(errors) + "\n"


def write_csv(path: Path, rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=TEMPLATE_COLUMNS)
        w.writeheader()
        w.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--speaker", required=True)
    ap.add_argument("--condition", default="quiet")
    ap.add_argument("--models", default="small,large-v3-turbo")
    ap.add_argument("--recordings", type=Path, default=HERE / "recordings")
    ap.add_argument("--results", type=Path, default=HERE / "results")
    ap.add_argument("--prompts", type=Path, default=HERE / "prompts_el.csv")
    ap.add_argument(
        "--model-dir",
        default=os.environ.get("WHISPER_MODEL_DIR")
        or ("/run/media/alex/Games/whisper-models" if Path("/run/media/alex/Games").is_dir() else None),
    )
    args = ap.parse_args(argv)

    folder = args.recordings / args.speaker / args.condition
    if not folder.is_dir():
        print(f"No recordings in {folder}. Record first with record_prompts.py.", file=sys.stderr)
        return 2
    meta_path = folder / "session.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    with args.prompts.open(encoding="utf-8", newline="") as f:
        prompts = list(csv.DictReader(f))

    models = [m.strip() for m in args.models.split(",") if m.strip()]
    results = evaluate(models, prompts, folder, default_factory(args.model_dir), meta)

    args.results.mkdir(parents=True, exist_ok=True)
    stem = f"{args.speaker}_{args.condition}"
    for name, rows in results.items():
        write_csv(args.results / f"{stem}_{name}.csv", rows)
    summary = summarise(results, len(prompts))
    header = f"# Whisper evaluation: speaker {args.speaker}, condition {args.condition}\n\n"
    (args.results / f"{stem}_summary.md").write_text(header + summary, encoding="utf-8")
    print("\n" + summary)
    print(f"Saved to {args.results}/{stem}_*.csv and {stem}_summary.md")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
