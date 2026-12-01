#!/usr/bin/env python3
"""vibe-edit: turn a video link or file into a short text report that Claude can read cheaply.

    python vibe.py analyze <url-or-file> [--lang en] [--frames] [--cookies-from-browser firefox]
    python vibe.py doctor

Everything chatty goes to stderr. Only the report goes to stdout, because that is what Claude reads.
Videos never go through Claude: ffmpeg and Whisper measure and transcribe on this computer, for free.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"
SCENE_THRESHOLD = 0.3  # ffmpeg scene-change score that counts as a cut
SILENCE_DB = -35  # quieter than this is silence
SILENCE_MIN = 0.4  # seconds of quiet that count as a gap
MAX_REPORT_WORDS = 500  # transcript words printed in the report (the full one stays in a file)


def log(*a) -> None:
    print(*a, file=sys.stderr, flush=True)


def progress(percent: float, label: str) -> None:
    """A machine-readable progress line on stderr (the phone page turns it into a bar). Stdout stays the report only."""
    print(f"@@PROGRESS {max(0, min(100, int(percent)))} {label}", file=sys.stderr, flush=True)


def run(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess:
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if check and p.returncode != 0:
        raise RuntimeError(f"{Path(cmd[0]).name} failed: {p.stderr.strip()[-600:]}")
    return p


def need(tool: str) -> str:
    path = shutil.which(tool)
    if not path:
        raise RuntimeError(f"{tool} was not found. Run Install.cmd (or `winget install Gyan.FFmpeg`) and open a new window.")
    return path


# ---------------------------------------------------------------- parsing (pure, tested)

def parse_scenes(stderr: str) -> list[float]:
    """Cut times from `select=gt(scene,x),showinfo` output."""
    return [float(t) for t in re.findall(r"pts_time:([0-9.]+)", stderr) if float(t) > 0]


def parse_silence(stderr: str, duration: float) -> list[tuple[float, float]]:
    """(start, end) gaps from silencedetect output. A gap still open at the end runs to the video's end."""
    gaps: list[tuple[float, float]] = []
    start: float | None = None
    for line in stderr.splitlines():
        m = re.search(r"silence_start: (-?[0-9.]+)", line)
        if m:
            start = max(0.0, float(m.group(1)))
            continue
        m = re.search(r"silence_end: (-?[0-9.]+)", line)
        if m and start is not None:
            gaps.append((start, float(m.group(1))))
            start = None
    if start is not None and duration > start:
        gaps.append((start, duration))
    return gaps


def parse_loudness(stderr: str) -> float | None:
    """Integrated loudness (LUFS) from the ebur128 summary; the last `I:` line is the summary."""
    found = re.findall(r"\bI:\s+(-?[0-9.]+)\s+LUFS", stderr)
    return float(found[-1]) if found else None


def clock(seconds: float) -> str:
    s = int(round(seconds))
    return f"{s // 60}:{s % 60:02d}"


def short_number(n) -> str:
    if n is None:
        return "?"
    n = float(n)
    for limit, suffix in ((1e9, "B"), (1e6, "M"), (1e3, "K")):
        if n >= limit:
            return f"{n / limit:.1f}".rstrip("0").rstrip(".") + suffix
    return str(int(n))


# ---------------------------------------------------------------- measuring

def probe(video: Path) -> dict:
    d = json.loads(run([need("ffprobe"), "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(video)]).stdout)
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), {})
    w, h = int(v.get("width") or 0), int(v.get("height") or 0)
    rotation = 0
    for sd in v.get("side_data_list", []) or []:
        rotation = int(sd.get("rotation", rotation) or 0)
    rotation = int((v.get("tags") or {}).get("rotate", rotation) or 0) if not rotation else rotation
    if abs(rotation) % 180 == 90:  # phone clips are often stored sideways with a rotate flag
        w, h = h, w
    num, _, den = (v.get("r_frame_rate") or "0/1").partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 0.0
    return {
        "width": w,
        "height": h,
        "fps": round(fps, 1),
        "duration": float(d.get("format", {}).get("duration") or v.get("duration") or 0),
        "has_audio": any(s.get("codec_type") == "audio" for s in d.get("streams", [])),
    }


def measure_cuts(video: Path) -> list[float]:
    p = run([need("ffmpeg"), "-hide_banner", "-nostats", "-i", str(video), "-an",
             "-vf", f"select='gt(scene,{SCENE_THRESHOLD})',showinfo", "-f", "null", "-"], check=False)
    return parse_scenes(p.stderr)


def measure_audio(video: Path, duration: float) -> tuple[list[tuple[float, float]], float | None]:
    p = run([need("ffmpeg"), "-hide_banner", "-nostats", "-i", str(video), "-vn",
             "-af", f"silencedetect=noise={SILENCE_DB}dB:d={SILENCE_MIN},ebur128", "-f", "null", "-"], check=False)
    return parse_silence(p.stderr, duration), parse_loudness(p.stderr)


def contact_sheet(video: Path, duration: float, dest: Path, n: int = 6) -> Path | None:
    """One small picture with n frames in a grid: the cheap way for Claude to 'see' a video."""
    if duration <= 0:
        return None
    cols = 3
    rows = (n + cols - 1) // cols
    p = run([need("ffmpeg"), "-hide_banner", "-y", "-i", str(video), "-vf",
             f"fps={n / duration:.4f},scale=270:-2,tile={cols}x{rows}", "-frames:v", "1", "-q:v", "4", str(dest)], check=False)
    return dest if p.returncode == 0 and dest.exists() else None


def _add_nvidia_dlls() -> None:
    """Windows: make the pip-installed CUDA libraries (nvidia-cublas/cudnn) findable by Whisper."""
    try:
        import nvidia  # type: ignore  # namespace package from the nvidia-* wheels
    except ImportError:
        return
    for base in getattr(nvidia, "__path__", []):
        for b in Path(base).glob("*/bin"):
            os.environ["PATH"] = str(b) + os.pathsep + os.environ.get("PATH", "")
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(str(b))


def load_audio(video: Path):
    """The speech as 16 kHz mono floats, decoded by ffmpeg. Whisper's own decoder (PyAV) breaks on some versions."""
    import numpy as np  # type: ignore  # installed together with faster-whisper

    p = subprocess.run([need("ffmpeg"), "-hide_banner", "-loglevel", "error", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                       capture_output=True)
    if p.returncode != 0 or not p.stdout:
        raise RuntimeError(f"could not read the audio: {p.stderr.decode('utf-8', 'replace').strip()[-300:]}")
    return np.frombuffer(p.stdout, dtype=np.float32)


def transcribe(video: Path, lang: str, model_name: str, duration: float = 0.0, force_cpu: bool = False) -> tuple[dict | None, str | None]:
    _add_nvidia_dlls()
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError:
        return None, "faster-whisper is not installed (run Install.cmd)"
    try:
        audio = load_audio(video)
    except (RuntimeError, ImportError) as e:
        return None, str(e)
    last: Exception | None = None
    for device, ctype in ((("cpu", "int8"),) if force_cpu else (("cuda", "float16"), ("cpu", "int8"))):  # GPU first, CPU if the GPU path breaks (or only CPU when asked)
        try:
            if device == "cuda":
                import ctranslate2  # type: ignore
                if ctranslate2.get_cuda_device_count() == 0:
                    continue
            log(f"transcribing with {model_name} on {device} ...")
            progress(45, "Loading the speech model (the first time it downloads, a few minutes)")
            model = WhisperModel(model_name, device=device, compute_type=ctype)
            segs, info = model.transcribe(audio, language=None if lang == "auto" else lang, word_timestamps=True, vad_filter=True)
            segments, words = [], []
            for s in segs:
                if duration > 0:
                    progress(55 + 40 * min(1.0, s.end / duration), "Transcribing the speech")
                text = s.text.strip()
                if text:
                    segments.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": text})
                for w in s.words or []:
                    words.append([round(w.start, 2), round(w.end, 2), w.word.strip()])
            return {"language": info.language, "model": model_name, "device": device, "segments": segments, "words": words}, None
        except Exception as e:  # noqa: BLE001 - any GPU/model problem should fall back, not crash
            last = e
            log(f"  {device} failed: {e}")
    return None, f"transcription failed: {last}"


# ---------------------------------------------------------------- download

def parse_json3(text: str, lang: str, auto: bool) -> dict | None:
    """YouTube caption file (json3) -> the same shape Whisper gives. None if there is too little text to trust."""
    try:
        events = json.loads(text).get("events", [])
    except (ValueError, AttributeError):
        return None
    segments: list[dict] = []
    for ev in events:
        segs = ev.get("segs")
        if not segs:
            continue
        t = re.sub(r"\s+", " ", "".join(x.get("utf8", "") for x in segs)).strip()
        if not t or (segments and t in segments[-1]["text"]):
            continue
        start = ev.get("tStartMs", 0) / 1000
        end = start + ev.get("dDurationMs", 0) / 1000
        if segments and t.startswith(segments[-1]["text"]):  # a line that keeps growing: keep the longest version
            segments[-1].update(text=t, end=round(end, 2))
            continue
        segments.append({"start": round(start, 2), "end": round(end, 2), "text": t})
    words = []
    for sg in segments:
        ws = sg["text"].split()
        step = (sg["end"] - sg["start"]) / len(ws) if ws and sg["end"] > sg["start"] else 0.0
        words += [[round(sg["start"] + i * step, 2), round(sg["start"] + (i + 1) * step, 2), w] for i, w in enumerate(ws)]
    if len(words) < 5:
        return None
    return {"language": lang, "model": "youtube-captions", "device": "", "source": "YouTube captions (auto-generated)" if auto else "YouTube captions (written by the creator)", "segments": segments, "words": words}


def load_captions(folder: Path, info: dict, lang: str) -> dict | None:
    files = sorted(folder.glob("video.*.json3"))
    if not files:
        return None
    f = files[0]
    code = f.name[len("video."):-len(".json3")]
    auto = code not in (info.get("subtitles") or {})
    try:
        return parse_json3(f.read_text(encoding="utf-8"), code.split("-")[0] or lang, auto)
    except OSError:
        return None


def is_youtube(url: str) -> bool:
    return bool(re.match(r"^https?://([a-z0-9-]+\.)?(youtube\.com|youtu\.be)/", url, re.I))


def download(url: str, folder: Path, cookies: str | None, browser: str | None, lang: str = "en", captions: bool = True) -> tuple[Path, dict]:
    cmd = [sys.executable, "-m", "yt_dlp", "--no-playlist", "--no-progress", "--no-warnings",
           "-f", "bv*[height<=720]+ba/b[height<=720]/b", "--merge-output-format", "mp4",
           "--write-info-json", "-o", str(folder / "video.%(ext)s")]
    if captions and is_youtube(url):  # YouTube already has captions: fetching them takes a second, no speech-to-text needed
        langs = {"en": "en.*,en", "ml": "ml.*,ml"}.get(lang, "en.*,ml.*")
        cmd += ["--write-subs", "--write-auto-subs", "--sub-langs", langs, "--sub-format", "json3", "--no-write-comments"]
    if cookies:
        cmd += ["--cookies", cookies]
    if browser:
        cmd += ["--cookies-from-browser", browser]
    log("downloading ...")
    p = run(cmd + [url], check=False)
    video = next((f for f in sorted(folder.glob("video.*")) if f.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov")), None)
    if p.returncode != 0 or video is None:
        err = (p.stderr or "").strip()
        hint = ""
        if "No module named yt_dlp" in err:
            hint = " (yt-dlp is not installed: run Install.cmd)"
        elif re.search(r"login|log in|sign in|cookies|rate-limit|empty media", err, re.I):
            hint = (" (this site wants a login: add --cookies-from-browser firefox, or --cookies cookies.txt exported from your browser. "
                    "Chrome on Windows often blocks cookie reading, so Firefox is the easy choice)")
        raise RuntimeError(f"download failed{hint}: {err[-400:]}")
    info_file = folder / "video.info.json"
    info = json.loads(info_file.read_text(encoding="utf-8")) if info_file.exists() else {}
    return video, info


# ---------------------------------------------------------------- report

def build_report(m: dict) -> str:
    dur = m["duration"]
    cuts = m["cuts"]
    gaps = m["silence_gaps"]
    silent = sum(e - s for s, e in gaps)
    silence_pct = 100 * silent / dur if dur else 0
    cuts_min = len(cuts) / dur * 60 if dur else 0
    shots = [b - a for a, b in zip([0.0] + cuts, cuts + [dur])]
    avg_shot = sum(shots) / len(shots) if shots else dur
    tr = m.get("transcript")
    words = tr["words"] if tr else []
    n_words = len(words)
    first_word = words[0][0] if words else None
    wpm = n_words / dur * 60 if dur else 0
    orient = "vertical" if m["height"] > m["width"] else "horizontal" if m["width"] > m["height"] else "square"

    notes = []  # rule-of-thumb flags: Claude makes the actual judgement
    if cuts and cuts[0] > 3:
        notes.append(f"first cut only at {cuts[0]:.1f}s")
    if first_word is not None and first_word > 2:
        notes.append(f"nobody speaks until {first_word:.1f}s (slow hook)")
    if silence_pct > 15:
        notes.append(f"lots of dead air: {silence_pct:.0f}% silent in {len(gaps)} gaps")
    if orient == "vertical" and dur and cuts_min < 8:
        notes.append(f"slow cutting for a short: {cuts_min:.0f} cuts/min")
    if cuts_min > 45:
        notes.append(f"very fast cutting: {cuts_min:.0f} cuts/min")
    if m["loudness"] is not None and not -17 <= m["loudness"] <= -11:
        notes.append(f"loudness {m['loudness']:.1f} LUFS (platforms aim near -14)")
    if m["has_audio"] and tr is not None and n_words == 0:
        notes.append("no speech found (music only?)")
    if n_words >= 20 and (wpm > 190 or wpm < 100):
        notes.append(f"speaking pace {wpm:.0f} words/min (normal is 130-170)")

    out = [f"# {m['title'] or 'Untitled'}"]
    src = [m["uploader"] or None, m["platform"] or None, m["posted"] or None]
    out.append("Source: " + " | ".join(x for x in src if x) + f" | {m['url']}")
    if m["views"] is not None or m["likes"] is not None:
        out.append(f"Stats: {short_number(m['views'])} views, {short_number(m['likes'])} likes, {short_number(m['comments'])} comments")
    out.append(f"Video: {m['width']}x{m['height']} {orient}, {dur:.1f}s ({clock(dur)}), {m['fps']:g} fps, audio: {'yes' if m['has_audio'] else 'NO'}")
    out.append(f"Pace: {len(cuts)} cuts, {cuts_min:.0f} cuts/min, average shot {avg_shot:.1f}s" + (f", first cut at {cuts[0]:.1f}s" if cuts else ""))
    if m["has_audio"]:
        loud = f"{m['loudness']:.1f} LUFS" if m["loudness"] is not None else "?"
        out.append(f"Audio: loudness {loud}, silence {silence_pct:.0f}% ({len(gaps)} gaps over {SILENCE_MIN}s)")
    if tr:
        out.append(f"Speech: {n_words} words, {wpm:.0f} words/min" + (f", starts at {first_word:.1f}s" if first_word is not None else "") + f", language {tr['language']}" + (f", source: {tr['source']}" if tr.get("source") else ""))
    out.append("Notes (rule of thumb, you judge): " + ("; ".join(notes) if notes else "nothing unusual"))
    if m["caption"]:
        out.append(f"Post text: {m['caption']}")
    out.append("")
    if tr and tr["segments"]:
        out.append("Transcript:")
        used = 0
        for seg in tr["segments"]:
            w = len(seg["text"].split())
            if used + w > MAX_REPORT_WORDS and used:
                out.append(f"... (+{n_words - used} more words in transcript.txt)")
                break
            out.append(f"[{clock(seg['start'])}] {seg['text']}")
            used += w
    elif m.get("transcript_note"):
        out.append(f"Transcript: not available ({m['transcript_note']})")
    if m.get("frames"):
        out.append(f"\nFrames: {m['frames']}")
    out.append(f"Files: {m['folder']}")
    return "\n".join(out) + "\n"


# ---------------------------------------------------------------- commands

def meta_from_info(info: dict, url: str) -> dict:
    caption = re.sub(r"\s+", " ", (info.get("description") or "").strip())
    posted = info.get("upload_date") or ""
    if re.fullmatch(r"\d{8}", posted):
        posted = f"{posted[:4]}-{posted[4:6]}-{posted[6:]}"
    return {
        "title": info.get("title") or "",
        "uploader": info.get("uploader") or info.get("channel") or "",
        "platform": info.get("extractor_key") or "",
        "posted": posted,
        "views": info.get("view_count"),
        "likes": info.get("like_count"),
        "comments": info.get("comment_count"),
        "caption": caption[:300] + ("..." if len(caption) > 300 else ""),
        "url": info.get("webpage_url") or url,
    }


def needs_redo(report_text: str) -> bool:
    """A saved report whose transcript FAILED (not skipped on purpose, not a silent video) should be made again."""
    return bool(re.search(r"Transcript: not available \((?!skipped|video has no audio)", report_text))


def cmd_analyze(a: argparse.Namespace) -> int:
    src = a.source
    is_url = bool(re.match(r"^https?://", src))
    if is_url:
        key = hashlib.sha1(src.encode()).hexdigest()[:8]
    else:
        p = Path(src).expanduser().resolve()
        if not p.is_file():
            log(f"file not found: {src}")
            return 2
        key = hashlib.sha1(f"{p}{p.stat().st_size}{p.stat().st_mtime_ns}".encode()).hexdigest()[:8]
    folder = OUT / key
    report = folder / "report.md"
    if report.exists() and not a.force and not needs_redo(report.read_text(encoding="utf-8")):
        log("already analysed, showing the saved report (use --force to redo)")
        sys.stdout.write(report.read_text(encoding="utf-8"))
        return 0
    folder.mkdir(parents=True, exist_ok=True)
    try:
        if is_url:
            progress(5, "Downloading the video")
            video, info = download(src, folder, a.cookies, a.cookies_from_browser, a.lang, captions=not a.whisper)
            meta = meta_from_info(info, src)
            captions = None if a.whisper else load_captions(folder, info, a.lang)
        else:
            video = Path(src).expanduser().resolve()
            meta = meta_from_info({"title": (a.title or video.stem)[:100]}, str(video))
            captions = None
        log("measuring ...")
        progress(30, "Measuring cuts, silence and loudness")
        meta.update(probe(video))
        meta["cuts"] = measure_cuts(video)
        meta["silence_gaps"], meta["loudness"] = measure_audio(video, meta["duration"]) if meta["has_audio"] else ([], None)
        meta["transcript"], meta["transcript_note"] = (None, "video has no audio")
        if captions and not a.no_transcript:
            log("using the video's own captions (no speech-to-text needed)")
            meta["transcript"], meta["transcript_note"] = captions, None
        elif meta["has_audio"] and not a.no_transcript:
            lang = a.lang
            model = a.model or ("small" if lang == "en" else "large-v3")
            meta["transcript"], meta["transcript_note"] = transcribe(video, lang, model, meta["duration"], force_cpu=a.cpu)
        elif a.no_transcript:
            meta["transcript_note"] = "skipped with --no-transcript"
        meta["frames"] = None
        if a.frames:
            sheet = contact_sheet(video, meta["duration"], folder / "frames.jpg")
            meta["frames"] = str(sheet) if sheet else None
        meta["folder"] = str(folder)
    except RuntimeError as e:
        log(f"error: {e}")
        return 1
    tr = meta["transcript"]
    if tr:
        (folder / "transcript.json").write_text(json.dumps(tr, ensure_ascii=False), encoding="utf-8")
        (folder / "transcript.txt").write_text("\n".join(f"[{clock(s['start'])}] {s['text']}" for s in tr["segments"]), encoding="utf-8")
    numbers = {k: v for k, v in meta.items() if k not in ("transcript", "transcript_note")}
    (folder / "analysis.json").write_text(json.dumps(numbers, ensure_ascii=False, indent=1), encoding="utf-8")
    progress(98, "Writing the report")
    text = build_report(meta)
    report.write_text(text, encoding="utf-8")
    sys.stdout.write(text)
    return 0


def cmd_voice_test(a: argparse.Namespace) -> int:
    """The same sentence in several voices, saved to exports/ so they can be played on the phone."""
    import voice as vm

    wanted = [v.strip() for v in a.voices.split(",") if v.strip()] or list(vm.VOICES)
    bad = [v for v in wanted if v not in vm.VOICES]
    if bad:
        log(f"unknown voice: {', '.join(bad)}")
        return 2
    out_dir = ROOT / "exports"
    out_dir.mkdir(exist_ok=True)
    lines = []
    try:
        vm.ensure_packages(progress)  # installs soundfile and kokoro-onnx the first time (before anything imports them)
        import soundfile as sf  # type: ignore

        for i, v in enumerate(wanted):
            progress(10 + 85 * i / len(wanted), f"Speaking with {v}")
            samples, sr = vm.synth_text(vm.SAMPLE_TEXT, v, 1.0, progress)
            sf.write(str(out_dir / f"voice-test-{v}.wav"), samples, sr)
            lines.append(f"- voice-test-{v}.wav: {vm.VOICES[v]}, {len(samples) / sr:.1f} s")
    except (vm.VoiceError, ImportError) as e:
        log(f"error: {e}")
        return 1
    print("# Voice test: it works\n\nSaid the same sentence in " + str(len(lines)) + " voices (free, on this laptop, no internet needed after the first download):\n\n" + "\n".join(lines) + "\n\nFind them under Graphics > Made by the laptop, tap Play on each, and tell Claude which voice you like. Then choose it when you make the video.")
    return 0


def cmd_render(a: argparse.Namespace) -> int:
    """Makes the video from a plan file written by the phone page (see phone/src/plan.mjs)."""
    import render as rd
    import voice as vm

    try:
        plan = json.loads(Path(a.plan).read_text(encoding="utf-8"))
        if plan.get("voice") != "original":
            vm.ensure_packages(progress)  # installs the voice packages the first time (before anything imports them)
        res = rd.render(plan, ROOT / "exports", a.name, progress)
    except (rd.RenderError, vm.VoiceError, OSError, ValueError, KeyError, ImportError) as e:
        log(f"error: {e}")
        return 1
    w, h = res["size"]
    rows = "\n".join(f"{i}. {p['label']}: voice {p['voice_seconds']} s, video {p['source_seconds']} s, played at {p['speed']}x{rd.speed_note(p['speed'])}" for i, p in enumerate(res["parts"], 1))
    print(f"# Video made: {res['file'].name}\nOUTPUT: {res['file'].name}\n\nLength {res['seconds']:.1f} s, {w}x{h}, voice {plan.get('voice')}, {'your own voice kept' if plan.get('voice') == 'original' else 'original sound ' + ('kept quietly' if plan.get('sound') == 'quiet' else 'removed')}.\n\n{rows}\n\nFind it under Graphics > Made by the laptop: Play it, then Download it to your phone.")
    return 0


def cmd_doctor(_: argparse.Namespace) -> int:
    ok = True

    def line(name: str, good: bool, detail: str) -> None:
        nonlocal ok
        ok = ok and good
        print(f"[{'OK' if good else 'MISSING'}] {name}: {detail}")

    for t in ("ffmpeg", "ffprobe"):
        line(t, bool(shutil.which(t)), shutil.which(t) or "not found (winget install Gyan.FFmpeg, then open a new window)")
    try:
        import yt_dlp  # type: ignore
        line("yt-dlp", True, yt_dlp.version.__version__)
    except ImportError:
        line("yt-dlp", False, "run Install.cmd")
    _add_nvidia_dlls()
    try:
        import faster_whisper  # type: ignore
        line("faster-whisper", True, faster_whisper.__version__)
        try:
            import ctranslate2  # type: ignore
            n = ctranslate2.get_cuda_device_count()
            print(f"[{'OK' if n else 'INFO'}] GPU for Whisper: {'CUDA ready' if n else 'no CUDA found, it will use the CPU (slower, still works)'}")
        except Exception as e:  # noqa: BLE001
            print(f"[INFO] GPU check failed ({e}); CPU will be used")
    except ImportError:
        line("faster-whisper", False, "run Install.cmd")
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="vibe", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    an = sub.add_parser("analyze", help="video URL or file -> short text report")
    an.add_argument("source", help="a link (YouTube, Instagram, TikTok, ...) or a video file")
    an.add_argument("--lang", default="en", help="speech language: en (default), ml for Malayalam, or auto")
    an.add_argument("--model", help="Whisper model (default: small for English, large-v3 otherwise)")
    an.add_argument("--frames", action="store_true", help="also make one picture with 6 frames (costs image tokens when Claude opens it)")
    an.add_argument("--title", help="a name for the report (used for files, e.g. the original name of an uploaded video)")
    an.add_argument("--cpu", action="store_true", help="transcribe on the CPU only (slower; for when the graphics card path keeps failing)")
    an.add_argument("--whisper", action="store_true", help="always transcribe with Whisper, even if YouTube has captions")
    an.add_argument("--no-transcript", action="store_true", help="numbers only, skip speech to text")
    an.add_argument("--cookies-from-browser", metavar="BROWSER", help="e.g. firefox: for logins (Instagram private/limited)")
    an.add_argument("--cookies", metavar="FILE", help="cookies.txt exported from your browser")
    an.add_argument("--force", action="store_true", help="redo even if a saved report exists")
    an.set_defaults(fn=cmd_analyze)
    vt = sub.add_parser("voice-test", help="say one sentence in several free voices")
    vt.add_argument("--voices", default="", help="comma-separated voice ids (default: all the listed English male voices)")
    vt.set_defaults(fn=cmd_voice_test)
    rn = sub.add_parser("render", help="make the video from a plan file")
    rn.add_argument("--plan", required=True, help="the plan file (JSON) written by the phone page")
    rn.add_argument("--name", default="reel", help="base name of the video file")
    rn.set_defaults(fn=cmd_render)
    dr = sub.add_parser("doctor", help="check that everything is installed")
    dr.set_defaults(fn=cmd_doctor)
    args = ap.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
