"""voice.py: free text-to-speech on this laptop. Uses Kokoro (open model, ONNX, runs on the CPU, so it also works when
the NVIDIA card is off). Nothing is sent anywhere: the packages come from PyPI and the model files (about 120 MB) are
downloaded once from the project's GitHub release into ~/.vibeedit/models.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Callable

MODEL_BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
MODEL_FILE = "kokoro-v1.0.int8.onnx"
VOICES_FILE = "voices-v1.0.bin"
MIN_SIZES = {MODEL_FILE: 80_000_000, VOICES_FILE: 20_000_000}  # anything smaller is a broken download

# id -> short description (the model has many more voices; these are good English male ones)
VOICES = {
    "am_michael": "American, male",
    "am_adam": "American, male (deeper)",
    "am_eric": "American, male",
    "am_liam": "American, male (younger)",
    "am_onyx": "American, male (low)",
    "bm_george": "British, male",
    "bm_daniel": "British, male",
    "bm_lewis": "British, male",
}
DEFAULT_VOICE = "am_michael"
SAMPLE_TEXT = "My rule is simple: I never touch the keyboard. I turn my laptop on from my phone, and everything starts by itself."
GAP_SECONDS = 0.12  # between sentences inside one line

Progress = Callable[[float, str], None]


class VoiceError(RuntimeError):
    pass


def models_dir() -> Path:
    return Path(os.environ.get("VIBE_MODELS_DIR") or Path.home() / ".vibeedit" / "models")


def ensure_packages(progress: Progress) -> None:
    """The voice packages are installed on first use (a minute), so updating the code never breaks the analyzer."""
    try:
        import kokoro_onnx  # noqa: F401
        import soundfile  # noqa: F401
        return
    except ImportError:
        pass
    progress(2, "Installing the voice packages (first time only, about a minute)")
    p = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-q", "kokoro-onnx", "soundfile"], capture_output=True, text=True)
    if p.returncode != 0:
        raise VoiceError("Could not install the voice packages (kokoro-onnx, soundfile). Run vibe-edit's Install.cmd, or: pip install kokoro-onnx soundfile. " + (p.stderr or "").strip()[-200:])
    try:
        import kokoro_onnx  # noqa: F401
        import soundfile  # noqa: F401
    except ImportError as e:
        raise VoiceError(f"The voice packages were installed but cannot be loaded: {e}") from e


def ensure_models(progress: Progress, lo: float = 5, hi: float = 15) -> tuple[Path, Path]:
    d = models_dir()
    d.mkdir(parents=True, exist_ok=True)
    paths = []
    names = list(MIN_SIZES)
    for i, name in enumerate(names):
        target = d / name
        if target.exists() and target.stat().st_size >= MIN_SIZES[name]:
            paths.append(target)
            continue
        part = d / (name + ".part")
        url = f"{MODEL_BASE}/{name}"
        base = lo + (hi - lo) * i / len(names)
        span = (hi - lo) / len(names)
        progress(base, f"Downloading the voice model {name} (first time only)")
        try:
            with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
                total = int(r.headers.get("Content-Length") or 0)
                got = 0
                last = -1
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk)
                    got += len(chunk)
                    if total and int(100 * got / total) // 10 != last:
                        last = int(100 * got / total) // 10
                        progress(base + span * got / total, f"Downloading the voice model {name}: {int(100 * got / total)}%")
        except OSError as e:
            part.unlink(missing_ok=True)
            raise VoiceError(f"Could not download {name} from {url}: {e}. You can download it yourself into {d}.") from e
        if part.stat().st_size < MIN_SIZES[name]:
            part.unlink(missing_ok=True)
            raise VoiceError(f"The download of {name} was incomplete. Try again.")
        part.replace(target)
        paths.append(target)
    return paths[0], paths[1]


_engine = None


def load_engine(progress: Progress):
    global _engine
    if _engine is None:
        ensure_packages(progress)
        model, voices = ensure_models(progress)
        from kokoro_onnx import Kokoro  # type: ignore

        progress(16, "Loading the voice")
        _engine = Kokoro(str(model), str(voices))
    return _engine


def split_sentences(text: str) -> list[str]:
    """Short pieces keep the voice natural and well inside the model's length limit."""
    t = re.sub(r"\s+", " ", re.sub(r"[\u0000-\u001f\u007f]", " ", text)).strip()
    parts = re.split(r"(?<=[.!?:;])\s+", t)
    out: list[str] = []
    for p in parts:
        while len(p) > 220:  # a very long sentence: cut at a comma or space
            cut = max(p.rfind(", ", 0, 220), p.rfind(" ", 0, 220))
            cut = cut if cut > 40 else 220
            out.append(p[:cut].strip())
            p = p[cut:].lstrip(", ")
        if p.strip():
            out.append(p.strip())
    return out


def trim_silence(samples, sr: int, keep: float = 0.04, floor: float = 0.01):
    """Cuts the quiet breath-like silence the model leaves at the start and end of a sentence (it makes the voice sound slow and gasping)."""
    import numpy as np  # type: ignore

    loud = np.flatnonzero(np.abs(samples) > floor)
    if loud.size == 0:
        return samples
    pad = int(sr * keep)
    return samples[max(0, loud[0] - pad): min(len(samples), loud[-1] + pad + 1)]


def synth_timed(text: str, voice: str, speed: float, progress: Progress):
    """Speech for one line of script: (float32 samples, sample rate, marks). `marks` lists each sentence with its start and end
    in seconds inside the line, which is how the captions are timed to the voice."""
    import numpy as np  # type: ignore

    if voice not in VOICES:
        raise VoiceError(f"Unknown voice {voice}. Choose one of: {', '.join(VOICES)}")
    k = load_engine(progress)
    lang = "en-gb" if voice.startswith("b") else "en-us"
    pieces, marks, sr, at = [], [], 24000, 0
    for sentence in split_sentences(text) or [text]:
        samples, sr = k.create(sentence, voice=voice, speed=float(speed), lang=lang)
        samples = trim_silence(np.asarray(samples, dtype=np.float32), sr)
        marks.append({"text": sentence, "start": at / sr, "end": (at + len(samples)) / sr})
        gap = np.zeros(int(sr * GAP_SECONDS), dtype=np.float32)
        pieces += [samples, gap]
        at += len(samples) + len(gap)
    audio = np.concatenate(pieces[:-1]) if pieces else np.zeros(1, dtype=np.float32)
    return audio, sr, marks


def synth_text(text: str, voice: str, speed: float, progress: Progress):
    """Speech for one line of script: (float32 samples, sample rate)."""
    samples, sr, _ = synth_timed(text, voice, speed, progress)
    return samples, sr
