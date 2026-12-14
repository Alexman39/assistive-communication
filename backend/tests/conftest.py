import os

# Unit tests use a fake transcriber; never load a real model at app startup.
os.environ.setdefault("WHISPER_PRELOAD", "0")
# Unit tests must not depend on voices installed on this machine.
os.environ["PIPER_VOICE_DIR"] = ""
