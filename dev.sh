#!/usr/bin/env bash
# Starts the local Whisper speech API (port 8000) and the web app (port 5173) together.
# Ctrl+C stops both.
#   WHISPER_MODEL=large-v3-turbo ./dev.sh     # choose another model
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
export WHISPER_MODEL="${WHISPER_MODEL:-small}"
# Models are large; keep them off the nearly-full /home partition when the Games drive is mounted.
if [[ -z "${WHISPER_MODEL_DIR:-}" && -d /run/media/alex/Games ]]; then
  export WHISPER_MODEL_DIR=/run/media/alex/Games/whisper-models
fi
# Optional local Greek voice (Piper). Without voices, the app uses the system voices.
if [[ -z "${PIPER_VOICE_DIR:-}" && -d /run/media/alex/Games/piper-voices ]]; then
  export PIPER_VOICE_DIR=/run/media/alex/Games/piper-voices
fi

if ss -ltn 2>/dev/null | grep -q ':8000 '; then
  echo "Port 8000 is already in use (speech API already running?). Stop it first." >&2
  exit 1
fi

if ss -ltn 2>/dev/null | grep -q ':5173 '; then
  echo "The web app is already running on http://localhost:5173 — starting only the speech API."
  cd "$ROOT/backend" && exec uv run --extra tts uvicorn app.main:app --host 127.0.0.1 --port 8000
fi

(cd "$ROOT/backend" && uv run --extra tts uvicorn app.main:app --host 127.0.0.1 --port 8000) &
BACKEND=$!
trap 'kill $BACKEND 2>/dev/null || true' EXIT INT TERM

echo "Speech API: http://127.0.0.1:8000/api/health  (model: $WHISPER_MODEL)"
cd "$ROOT/frontend" && npm run dev
