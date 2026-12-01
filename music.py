"""music.py: a simple background track made from scratch (no downloads, no licence worries): soft chords and a bass, with a
gentle pluck pattern ("chill") or a light beat ("upbeat"). It is only a bed under the voice; the render ducks it while someone speaks."""
from __future__ import annotations

from pathlib import Path

STYLES = ("chill", "upbeat")
CHORDS = [(57, 60, 64), (53, 57, 60), (48, 52, 55), (55, 59, 62)]  # A minor, F, C, G (MIDI notes)


def hz(note: int) -> float:
    return 440.0 * 2 ** ((note - 69) / 12)


def make_music(path: Path, seconds: float, style: str = "chill", sr: int = 44100) -> Path:
    import numpy as np  # type: ignore
    import soundfile as sf  # type: ignore

    if style not in STYLES:
        raise ValueError(f"Unknown music style {style}")
    bpm = 84 if style == "chill" else 112
    beat = 60.0 / bpm
    bar = 4 * beat
    bars = int(seconds / bar) + 2
    out = np.zeros((int((bars * bar + 1) * sr), 2), dtype=np.float64)
    rng = np.random.default_rng(7)
    for b in range(bars):
        chord = CHORDS[(b // 2) % len(CHORDS)]
        at = int(b * bar * sr)
        n = int(bar * sr)
        t = np.arange(n) / sr
        env = np.clip(t / 0.5, 0, 1) * np.clip((bar - t) / 0.7, 0, 1)
        left = np.zeros(n)
        right = np.zeros(n)
        for note in chord:  # a soft pad, slightly different in each ear
            f = hz(note)
            left += np.sin(2 * np.pi * f * 1.002 * t) + 0.25 * np.sin(4 * np.pi * f * t)
            right += np.sin(2 * np.pi * f * 0.998 * t) + 0.25 * np.sin(4 * np.pi * f * t)
        left *= env * 0.07
        right *= env * 0.07
        bass = np.sin(2 * np.pi * hz(chord[0] - 12) * t) * env * 0.16
        sig_l, sig_r = left + bass, right + bass
        steps = int(bar / (beat / 2))
        for k in range(steps):  # eighth notes
            s0 = int(k * beat / 2 * sr)
            m = min(int(0.35 * sr), n - s0)
            if m <= 0:
                continue
            tt = np.arange(m) / sr
            if style == "chill":
                note = chord[(0, 1, 2, 1, 0, 2, 1, 2)[k % 8]] + 12
                pluck = np.sin(2 * np.pi * hz(note) * tt) * np.exp(-tt * 9) * 0.06
                sig_l[s0:s0 + m] += pluck
                sig_r[s0:s0 + m] += pluck
            else:
                if k % 2 == 0:  # kick on the beat
                    kt = tt[: int(0.18 * sr)]
                    kick = np.sin(2 * np.pi * (45 * kt + 75 * (1 - np.exp(-kt * 30)) / 30 * 30)) * np.exp(-kt * 22) * 0.35
                    sig_l[s0:s0 + len(kick)] += kick
                    sig_r[s0:s0 + len(kick)] += kick
                else:  # a soft hat between them
                    hat = rng.standard_normal(int(0.04 * sr)) * np.exp(-np.arange(int(0.04 * sr)) / sr * 90) * 0.05
                    sig_l[s0:s0 + len(hat)] += hat
                    sig_r[s0:s0 + len(hat)] += hat
        out[at:at + n, 0] += sig_l
        out[at:at + n, 1] += sig_r
    out = out[: int(seconds * sr) + 1]
    peak = float(np.abs(out).max()) or 1.0
    out = out / peak * 0.6
    fade_in, fade_out = min(len(out), sr), min(len(out), 2 * sr)
    out[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
    out[-fade_out:] *= np.linspace(1, 0, fade_out)[:, None]
    sf.write(str(path), out.astype(np.float32), sr)
    return path
