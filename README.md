# Assistive Communication Web App — Panos Galaktidis thesis (2026–2027)

**Ανάπτυξη διαδικτυακής εφαρμογής για την υποβοήθηση ατόμων με προβλήματα όρασης / ακοής**

An accessible web app that converts speech to text and text to speech, in Greek first.

| Folder | Contents |
|---|---|
| `frontend/` | React + TypeScript app (Vite), unit tests (Vitest) and e2e/accessibility tests (Playwright + axe-core) |
| `evaluation/` | WER tool, Greek reading prompts, results template |
| `archive/browser-spike/` | Original single-file prototype (iteration 0), unchanged |

| `backend/` | Local speech API: FastAPI + faster-whisper (speech-to-text runs on this computer) |

**Quick start:** install [uv](https://docs.astral.sh/uv/) and Node.js, run `cd frontend && npm install` once, then from the repo root:

```bash
./dev.sh        # speech API on :8000 + web app on http://localhost:5173 (Chrome/Edge/Firefox)
```

The first start downloads the Whisper model (~0.5 GB for `small`). For the local Greek voice, put Piper voice files (`*.onnx` + `*.onnx.json`) in a folder and set `PIPER_VOICE_DIR` (dev.sh uses the Games drive). Without them, the app uses the system voices.

Status: vertical slice implemented and tested with simulated speech engines. Real Greek speech performance has **not** been measured yet.
