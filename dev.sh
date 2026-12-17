#!/usr/bin/env bash
# Starts the local Whisper speech API (port 8000) and the web app (port 5173) together.
# Ctrl+C stops both.
#   WHISPER_MODEL=large-v3-turbo ./dev.sh     # choose another model
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
# Machine-specific settings (model and voice folders) go in dev.local.sh, which is not committed:
#   export WHISPER_MODEL_DIR=/path/to/whisper-models
#   export PIPER_VOICE_DIR=/path/to/piper-voices
[[ -f "$ROOT/dev.local.sh" ]] && source "$ROOT/dev.local.sh"
export WHISPER_MODEL="${WHISPER_MODEL:-small}"
# Optional local Greek voice (Piper): use ./voices if it exists. Without voices, the app uses the system voices.
if [[ -z "${PIPER_VOICE_DIR:-}" && -d "$ROOT/voices" ]]; then
  export PIPER_VOICE_DIR="$ROOT/voices"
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
