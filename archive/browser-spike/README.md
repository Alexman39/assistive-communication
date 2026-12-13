# Panos Galaktidis — Assistive Communication Browser Spike

A small **experimental** Greek STT/TTS browser prototype. It is not the final thesis application.

## Run
Serve the directory over localhost with `python -m http.server 8000`, then open `http://localhost:8000` in a browser. Microphone permission and a supported browser are required for speech recognition. Speech recognition may use a remote browser-vendor service; do not record sensitive audio.

## Features
- Greek speech recognition when the browser exposes `SpeechRecognition` / `webkitSpeechRecognition`.
- Editable transcription and copy button.
- Text-to-speech through `speechSynthesis` with installed voices.
- Keyboard-accessible controls, visible focus, live status messages, and unsupported-feature messages.

## Limitations
- No guarantee of Greek recognition or Greek synthetic voice on every device/browser.
- No voice cloning, backend, messaging, user accounts, storage, or performance benchmarks.
- No claim of WCAG 2.2 conformance without systematic testing.
- This spike has not yet been browser-tested; behavior must be verified before it is treated as evidence.
