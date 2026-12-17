# Assistive Communication: speech ↔ text in Greek

**Ανάπτυξη διαδικτυακής εφαρμογής για την υποβοήθηση ατόμων με προβλήματα όρασης / ακοής**

[![Tests](https://github.com/Alexman39/assistive-communication/actions/workflows/tests.yml/badge.svg)](https://github.com/Alexman39/assistive-communication/actions/workflows/tests.yml)

An accessible web application that turns speech into text and text into speech, designed first for Greek, to help people with visual or hearing impairments communicate. It was developed as the prototype for the bachelor's thesis (πτυχιακή εργασία) of **Panos Galaktidis**.

Speech recognition and the Greek voice run **locally on the user's computer**: audio and text are not sent to third parties, and the app does not store them.

![The app: speech-to-text (top) and text-to-speech with the local Greek voice (bottom)](.github/assets/app-overview.png)

## Features

- **Speech to text:** local [Whisper](https://github.com/SYSTRAN/faster-whisper) recognition (Greek and English), with the browser's built-in recognition as an alternative. The text can be corrected, copied, downloaded or sent straight to speech.
- **Microphone check:** pick the microphone, see a live level meter, and record a 3-second test and play it back before dictating. The app warns when no sound is coming in.
- **Text to speech:** a local Greek neural voice ([Piper](https://github.com/OHF-Voice/piper1-gpl)), with the system voices as a fallback. Speed control, pause, stop and repeat.
- **Greek text normalisation for speech:** numbers, times, dates, amounts, phone numbers and common abbreviations are read as words, with the correct grammatical gender (e.g. «στις 5:30 μ.μ.» → «στις πέντε και μισή το απόγευμα»).
- **Accessibility:** keyboard operation, screen-reader announcements of every state change, three text sizes, and visible focus. Every screen is checked automatically with axe-core. The app has **not** been certified as WCAG 2.2 conformant.

## Running it locally

Requirements: [uv](https://docs.astral.sh/uv/) (Python) and Node.js. Then:

```bash
cd frontend && npm install && cd ..
./dev.sh        # speech service on :8000 and web app on http://localhost:5173
```

- The first start downloads the Whisper model (about 0.5 GB for `small`). Choose another model with `WHISPER_MODEL=large-v3-turbo ./dev.sh`.
- **Greek voice (optional):** put a Piper voice (`*.onnx` and `*.onnx.json`) in a `voices/` folder, or set `PIPER_VOICE_DIR`. Without a voice, the app uses the voices installed on the system.
- Machine-specific settings (model and voice folders) can go in `dev.local.sh`, which is not committed.

## Project structure

| Folder | Contents |
|---|---|
| `frontend/` | React + TypeScript app (Vite); unit tests (Vitest) and end-to-end and accessibility tests (Playwright + axe-core) |
| `backend/` | Local speech service: FastAPI, faster-whisper for speech to text, optional Piper for text to speech, Greek text normalisation |
| `evaluation/` | Tools for measuring recognition accuracy (word error rate) on recorded Greek sentences, and voice intelligibility |
| `archive/browser-spike/` | The first single-file prototype, kept unchanged for reference |

## Testing

```bash
cd frontend && npm run lint && npm run typecheck && npm test && npm run test:e2e
cd backend && uv run --extra tts pytest && uv run --extra tts pytest ../evaluation
```

The same checks run automatically on every push (see the badge above). Speech engines are replaced by test doubles in automated tests; real recognition accuracy and voice quality are measured separately with the tools in `evaluation/`.

## Status

Work in progress (December 2026). Implemented and tested: speech to text (local Whisper), microphone check, local Greek voice, Greek text normalisation. Not yet done: accuracy measurements on recorded speech, screen-reader testing, and studies with users.

## Third-party software and models

| Component | Licence |
|---|---|
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and the Whisper models | MIT |
| [piper-tts](https://github.com/OHF-Voice/piper1-gpl) | GPL-3.0-or-later, an **optional** dependency (`uv sync --extra tts`) |
| Piper voices | Each voice has its own licence. `el_GR-joy-medium` is CC BY-NC 4.0 (non-commercial use only). Voices are not included in this repository. |
| React, Vite, FastAPI and other libraries | See `frontend/package-lock.json` and `backend/uv.lock` |

## Licence

To be decided. Until a licence is added, all rights are reserved by the author.

## How to cite

See [`CITATION.cff`](CITATION.cff), or use **Cite this repository** on GitHub.
