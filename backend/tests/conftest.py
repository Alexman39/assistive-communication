import os

# Unit tests use a fake transcriber; never load a real model at app startup.
os.environ.setdefault("WHISPER_PRELOAD", "0")
