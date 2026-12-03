"""render.py: turn an edit plan (parts = video ranges + a voice-over line) into one finished video with ffmpeg.

For every part the voice line is spoken first; the video ranges of that part are then sped up or slowed (never below
0.8x, never above 8x) so they last exactly as long as the voice line (a last frame is held if the video is too short,
the end is trimmed if it is too long). Everything is joined, reframed to the project's shape, the original sound is removed
(or kept quietly) and the loudness is set to the level Instagram/YouTube aim for (-14 LUFS).
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Callable

import captions as captions_mod
import music as music_mod
import voice as voice_mod

FONT_DIR = Path(__file__).resolve().parent / "assets" / "fonts"
SHAPES = {"vertical": (1080, 1920), "horizontal": (1920, 1080), "square": (1080, 1080)}
PART_GAP = 0.35  # breathing room after each voice line (seconds)
LAST_GAP = 0.6
MIN_SPEED, MAX_SPEED = 0.8, 8.0
FPS = 30
Progress = Callable[[float, str], None]


class RenderError(RuntimeError):
    pass


def ff(*args: str) -> list[str]:
    exe = shutil.which("ffmpeg")
    if not exe:
        raise RenderError("ffmpeg was not found. Run Install.cmd.")
    return [exe, "-hide_banner", "-loglevel", "error", "-y", *args]


def run(cmd: list[str], what: str, cwd: Path | None = None) -> None:
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=str(cwd) if cwd else None)
    if p.returncode != 0:
        raise RenderError(f"{what} failed: {p.stderr.strip()[-400:]}")


def probe(path: str) -> dict:
    exe = shutil.which("ffprobe")
    if not exe:
        raise RenderError("ffprobe was not found. Run Install.cmd.")
    p = subprocess.run([exe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path], capture_output=True, text=True)
    if p.returncode != 0:
        raise RenderError(f"Could not read {Path(path).name}: {p.stderr.strip()[-200:]}")
    d = json.loads(p.stdout)
    return {"duration": float(d.get("format", {}).get("duration") or 0), "has_audio": any(s.get("codec_type") == "audio" for s in d.get("streams", []))}


def speed_factor(source_seconds: float, voice_seconds: float) -> float:
    """How much faster the video must play to last as long as the voice line (kept within sensible limits)."""
    if voice_seconds <= 0:
        raise RenderError("A voice line came out empty.")
    return max(MIN_SPEED, min(MAX_SPEED, source_seconds / voice_seconds))


def speed_note(f: float) -> str:
    """A plain-words flag for a part whose video plays too fast to follow (or is held because the video is too short)."""
    if f > 3.5:
        return " <- TOO FAST to follow: use a shorter time range, or a longer voice line"
    if f <= MIN_SPEED + 0.02:
        return " (the video was shorter than the voice, so its last frame is held)"
    return ""


def atempo_chain(f: float) -> str:
    """ffmpeg's atempo handles 0.5-2 per step, so a big change is several steps."""
    steps = []
    while f > 2.0:
        steps.append("atempo=2.0")
        f /= 2.0
    while f < 0.5:
        steps.append("atempo=0.5")
        f /= 0.5
    steps.append(f"atempo={f:.5f}")
    return ",".join(steps)


def reframe_filter(w: int, h: int, mode: str) -> str:
    if mode == "fill":  # crop to fill the whole frame
        return f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1"
    # fit: the whole picture, centred, on a blurred copy of itself (nothing is cropped)
    # the blurred background is made at a quarter of the size and scaled up: the same look, far less work
    sw, sh = w // 4, h // 4
    return (f"split[a][b];[a]scale={sw}:{sh}:force_original_aspect_ratio=increase,crop={sw}:{sh},boxblur=8:3,scale={w}:{h}[bg];"
            f"[b]scale={w}:{h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1")


SIDE_SHARE = 0.30  # how much of a landscape frame the screenshots take at the side
PANEL_COLOUR = "0x0e1116"


def image_size(path: str) -> tuple[int, int]:
    exe = shutil.which("ffprobe")
    if not exe:
        raise RenderError("ffprobe was not found. Run Install.cmd.")
    p = subprocess.run([exe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", path], capture_output=True, text=True)
    try:
        a, b = p.stdout.strip().split("x")[:2]
        return int(a), int(b)
    except ValueError:
        raise RenderError(f"Could not read the picture {Path(path).name}.")


def side_width(w: int) -> int:
    return int(w * SIDE_SHARE) // 2 * 2


def zoom_expr(kind: str, index: int, target: float) -> str:
    """The zoom factor over the part's time t (seconds): slow = a gentle push in (or pull out on every second part); punch = a quick push-in then a slow creep."""
    d = max(target, 1.0)
    if kind == "punch":
        return f"(1+0.14*min(t/0.35,1)+0.03*min(t/{d:.3f},1))"
    if index % 2 == 0:
        return f"(1+0.10*min(t/{d:.3f},1))"
    return f"(1.10-0.10*min(t/{d:.3f},1))"


def shot_box(w: int, h: int, iw: int, ih: int) -> dict:
    """Where a screenshot sits in the side panel: its picture origin (ox, oy), size shown (dw, dh), and whether it scrolls (a tall picture)."""
    side = side_width(w)
    mw = w - side
    pw, ph = side - 56, h - 112
    if ih * pw / iw > ph * 1.15:
        dw, dh, boxh, scroll = float(pw), ih * pw / iw, float(ph), True
    else:
        sc = min(pw / iw, ph / ih)
        dw, dh, boxh, scroll = iw * sc, ih * sc, ih * sc, False
    return {"ox": mw + (side - (dw + 8)) / 2 + 4, "oy": (h - (boxh + 8)) / 2 + 4, "dw": dw, "dh": dh, "boxh": boxh, "scroll": scroll, "ph": float(ph)}


def tap_events(parts: list[dict], starts: list[float], targets: list[float], marks: list[list[dict]], w: int, h: int) -> list[dict]:
    """Where and when each tap animation happens in the final video. A tap fires as a sentence of its part starts (so it follows what is
    being said); with more taps than sentences, the rest are spread evenly over the screenshot's time."""
    out = []
    for i, part in enumerate(parts):
        shots = part.get("shots", [])
        slot = targets[i] / max(1, len(shots))
        for j, s in enumerate(shots):
            taps = s.get("taps", [])
            if not taps:
                continue
            a, b = j * slot, (j + 1) * slot
            iw, ih = image_size(s["file"])
            box = shot_box(w, h, iw, ih)
            starts_in = [m["start"] for m in marks[i] if a - 0.01 <= m["start"] < b - 0.4]
            for k, tp in enumerate(taps):
                t_rel = starts_in[k] + 0.25 if k < len(starts_in) else a + (k + 0.5) * slot / len(taps)
                x = box["ox"] + tp["x"] / 100.0 * box["dw"]
                y = box["oy"] + tp["y"] / 100.0 * box["dh"]
                if box["scroll"]:
                    run = max(1.0, slot * 0.85)
                    off = (box["dh"] - box["ph"]) * min(max((t_rel - (a + 0.3)) / run, 0.0), 1.0)
                    y = box["oy"] + tp["y"] / 100.0 * box["dh"] - off
                    if not (box["oy"] <= y <= box["oy"] + box["ph"]):
                        continue  # that spot has scrolled out of view at this moment
                out.append({"t": starts[i] + t_rel, "x": x, "y": y})
    return out


def part_video_cmd(ranges: list[dict], factor: float, target: float, w: int, h: int, mode: str, out: Path, shots: list[dict] | None = None, zoom: str = "off", index: int = 0) -> list[str]:
    """One part's picture. With `shots` the video uses the left 70% of the frame and the phone screenshots take turns at the right."""
    shots = shots or []
    side = side_width(w) if shots else 0
    mw = w - side
    ins: list[str] = []
    chains = []
    for i, r in enumerate(ranges):
        ins += ["-ss", f"{r['start']:.3f}", "-t", f"{r['end'] - r['start']:.3f}", "-i", r["file"]]
        chains.append(f"[{i}:v]setpts=PTS-STARTPTS,fps={FPS},{reframe_filter(mw, h, mode)},format=yuv420p[v{i}]")
    joined = "".join(f"[v{i}]" for i in range(len(ranges)))
    graph = ";".join(chains) + f";{joined}concat=n={len(ranges)}:v=1:a=0[c];[c]setpts=PTS/{factor:.6f},tpad=stop_mode=clone:stop_duration={target + 5:.3f},trim=duration={target:.3f},setpts=PTS-STARTPTS,fps={FPS}[v]"
    if zoom in ("slow", "punch"):
        z = zoom_expr(zoom, index, target)
        graph += f";[v]scale=w='2*trunc(iw*{z}/2)':h='2*trunc(ih*{z}/2)':eval=frame,crop={mw}:{h}[v]"
    final = "[v]"
    if shots:
        n = len(ranges)
        pw, ph = side - 56, h - 112
        slot = target / len(shots)
        graph += f";[v]pad={w}:{h}:0:0:color={PANEL_COLOUR}[b0]"
        for j, s in enumerate(shots):
            ins += ["-loop", "1", "-framerate", str(FPS), "-t", f"{target + 1:.3f}", "-i", s["file"]]
            a, b = j * slot, (j + 1) * slot if j + 1 < len(shots) else target + 1
            iw, ih = image_size(s["file"])
            if ih * pw / iw > ph * 1.15:
                # a tall picture (a long screenshot of a page): shown at full width and scrolled slowly from the top to the bottom
                run_for = max(1.0, slot * 0.85)
                graph += f";[{n + j}:v]scale={pw}:-2,setpts=PTS+{a:.3f}/TB,crop={pw}:{ph}:0:'(ih-oh)*clip((t-{a + 0.3:.3f})/{run_for:.3f},0,1)',pad=iw+8:ih+8:4:4:color=0x3a4350,format=yuv420p[s{j}]"
            else:
                graph += f";[{n + j}:v]scale={pw}:{ph}:force_original_aspect_ratio=decrease,pad=iw+8:ih+8:4:4:color=0x3a4350,format=yuv420p[s{j}]"
            graph += f";[b{j}][s{j}]overlay=x={mw}+({side}-w)/2:y=(H-h)/2:enable='between(t,{a:.3f},{b:.3f})':shortest=0[b{j + 1}]"
        graph += f";[b{len(shots)}]trim=duration={target:.3f},setpts=PTS-STARTPTS[vf]"
        final = "[vf]"
    return ff(*ins, "-filter_complex", graph, "-map", final, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", str(out))


def part_audio_cmd(ranges: list[dict], has_audio: list[bool], factor: float, target: float, out: Path, gain: float = 1.0) -> list[str]:
    """The original sound of one part, sped like its video, as a 48 kHz stereo wav exactly `target` seconds long."""
    ins: list[str] = []
    chains = []
    for i, r in enumerate(ranges):
        dur = r["end"] - r["start"]
        if has_audio[i]:
            ins += ["-ss", f"{r['start']:.3f}", "-t", f"{dur:.3f}", "-i", r["file"]]
            chains.append(f"[{i}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a{i}]")
        else:
            ins += ["-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=r=48000:cl=stereo"]
            chains.append(f"[{i}:a]asetpts=PTS-STARTPTS[a{i}]")
    joined = "".join(f"[a{i}]" for i in range(len(ranges)))
    graph = ";".join(chains) + f";{joined}concat=n={len(ranges)}:v=0:a=1[c];[c]{atempo_chain(factor)},apad=whole_dur={target:.3f},atrim=duration={target:.3f},volume={gain:.3f}[a]"
    return ff(*ins, "-filter_complex", graph, "-map", "[a]", "-ar", "48000", "-ac", "2", str(out))


def original_marks(part: dict) -> list[dict]:
    """Caption sentences of a part that keeps the video's own voice: the transcript pieces inside each range, moved onto the part's timeline."""
    marks, offset = [], 0.0
    for r in part["ranges"]:
        for s in r.get("segments", []):
            a, b = max(float(s["start"]), r["start"]), min(float(s["end"]), r["end"])
            text = str(s.get("text", "")).strip()
            if b - a >= 0.2 and text:
                marks.append({"text": text, "start": a - r["start"] + offset, "end": b - r["start"] + offset})
        offset += r["end"] - r["start"]
    return marks


def unique_name(out_dir: Path, base: str) -> Path:
    p = out_dir / f"{base}.mp4"
    n = 2
    while p.exists():
        p = out_dir / f"{base} ({n}).mp4"
        n += 1
    return p


def render(plan: dict, out_dir: Path, base_name: str, progress: Progress, synth=None) -> dict:
    """Makes the video. Returns {"file": Path, "seconds": float, "parts": [...]}."""
    synth = synth or voice_mod.synth_timed
    parts = plan["parts"]
    if not parts:
        raise RenderError("The plan has no parts.")
    w, h = SHAPES.get(plan.get("shape", "vertical"), SHAPES["vertical"])
    mode = plan.get("reframe", "fit")
    own = plan.get("voice") == "original"  # keep the video's own voice (and caption it from its transcript) instead of a new voice-over
    quiet = plan.get("sound") == "quiet" and not own
    play = (not own) and any(p.get("play") for p in parts)  # a `+ Gameplay` part keeps the clip's own sound at normal speed and volume
    vname = plan.get("voice", voice_mod.DEFAULT_VOICE)
    speed = float(plan.get("speed", 1.0))
    zoom = plan.get("zoom", "off") if plan.get("zoom") in ("off", "slow", "punch") else "off"
    music_style = plan.get("music", "off") if plan.get("music") in music_mod.STYLES else "off"

    # 1. check every video range before spending time on anything else
    info: dict[str, dict] = {}
    for n, part in enumerate(parts, 1):
        for r in part["ranges"]:
            if r["file"] not in info:
                info[r["file"]] = probe(r["file"])
            dur = info[r["file"]]["duration"]
            if r["start"] >= dur - 0.2:
                raise RenderError(f"Part {n}: {r['start']:.0f}s is past the end of {r.get('name', 'the video')} ({dur:.0f}s long).")
            r["end"] = min(r["end"], dur)
            if r["end"] - r["start"] < 0.3:
                raise RenderError(f"Part {n}: the range in {r.get('name', 'the video')} is too short.")

    for n, part in enumerate(parts, 1):
        for s in part.get("shots", []):
            if not Path(s["file"]).is_file():
                raise RenderError(f"Part {n}: the screenshot {s.get('name', '')} is no longer on the laptop.")
        if part.get("shots") and (w, h) != SHAPES["horizontal"]:
            raise RenderError(f"Part {n}: screenshots go on the side of a landscape (16:9) video.")

    work = Path(tempfile.mkdtemp(prefix="vibe-render-"))
    try:
        if not own:
            import numpy as np  # type: ignore
            import soundfile as sf  # type: ignore

        # 2. the voice, one line at a time
        voice_chunks, targets, voice_secs, all_marks = [], [], [], []
        for i, part in enumerate(parts):
            if own:
                src = sum(r["end"] - r["start"] for r in part["ranges"])
                voice_secs.append(src)
                targets.append(src)
                all_marks.append(original_marks(part))
                continue
            if part.get("play"):  # gameplay with its own sound: no voice, the clip at 1x
                src = sum(r["end"] - r["start"] for r in part["ranges"])
                voice_secs.append(src)
                targets.append(src)
                all_marks.append([])
                voice_chunks.append(np.zeros(int(24000 * src), dtype=np.float32))
                sr = 24000
                continue
            progress(15 + 25 * i / len(parts), f"Speaking part {i + 1} of {len(parts)}")
            got = synth(part["text"], vname, speed, progress)
            samples, sr = got[0], got[1]
            vs = len(samples) / sr
            all_marks.append(got[2] if len(got) > 2 else [{"text": part["text"], "start": 0.0, "end": vs}])
            gap = LAST_GAP if i == len(parts) - 1 else PART_GAP
            voice_secs.append(vs)
            targets.append(vs + gap)
            voice_chunks.append(np.concatenate([samples, np.zeros(int(sr * gap), dtype=np.float32)]))
        voice_wav = work / "voice.wav"
        if not own:
            sf.write(str(voice_wav), np.concatenate(voice_chunks), sr)

        # 3. the video of each part, timed to its voice line
        results, video_parts, audio_parts = [], [], []
        for i, part in enumerate(parts):
            progress(40 + 45 * i / len(parts), f"Cutting part {i + 1} of {len(parts)}")
            src = sum(r["end"] - r["start"] for r in part["ranges"])
            f = speed_factor(src, targets[i])
            vid = work / f"part{i}.mp4"
            run(part_video_cmd(part["ranges"], f, targets[i], w, h, mode, vid, part.get("shots"), zoom, i), f"Cutting part {i + 1}")
            video_parts.append(vid)
            if quiet or own or play:
                aud = work / f"part{i}.wav"
                gain = 1.0 if (own or part.get("play")) else (0.12 if quiet else 0.0)
                run(part_audio_cmd(part["ranges"], [info[r["file"]]["has_audio"] for r in part["ranges"]], f, targets[i], aud, gain), f"The original sound of part {i + 1}")
                audio_parts.append(aud)
            results.append({"label": part.get("label", str(i + 1)), "voice_seconds": round(voice_secs[i], 2), "source_seconds": round(src, 2), "speed": round(f, 2), "slot_seconds": round(targets[i], 2)})

        # 4. join, mix and set the loudness
        progress(88, "Joining everything")
        listing = work / "list.txt"
        listing.write_text("".join(f"file '{p.as_posix()}'\n" for p in video_parts), encoding="utf-8")
        out = unique_name(out_dir, base_name)
        out_dir.mkdir(parents=True, exist_ok=True)
        cmd_in = ["-f", "concat", "-safe", "0", "-i", str(listing)]
        # the sound: the new voice (or the video's own voice), optionally with the original sound quiet under it, then a music bed
        if own or quiet or play:
            bg_list = work / "bg.txt"
            bg_list.write_text("".join(f"file '{p.as_posix()}'\n" for p in audio_parts), encoding="utf-8")
        if own:
            cmd_in += ["-f", "concat", "-safe", "0", "-i", str(bg_list)]
            vo = "[1:a]aresample=48000,aformat=channel_layouts=stereo[vo]"
            n_in = 2
        elif quiet or play:
            cmd_in += ["-i", str(voice_wav), "-f", "concat", "-safe", "0", "-i", str(bg_list)]
            vo = "[1:a]aresample=48000,aformat=channel_layouts=stereo[v];[2:a]anull[b];[v][b]amix=inputs=2:duration=first:normalize=0[vo]"
            n_in = 3
        else:
            cmd_in += ["-i", str(voice_wav)]
            vo = "[1:a]aresample=48000,aformat=channel_layouts=stereo[vo]"
            n_in = 2
        if music_style != "off":
            progress(86, "Making the music")
            music_wav = music_mod.make_music(work / "music.wav", sum(targets) + 1, music_style)
            cmd_in += ["-i", str(music_wav)]
            # the music steps back while someone speaks, and comes up in the gaps
            audio_graph = (f"{vo};[vo]asplit=2[vo1][vo2];[{n_in}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.5[m];"
                           f"[m][vo2]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=350[md];"
                           f"[vo1][md]amix=inputs=2:duration=first:normalize=0:weights='1 0.45',loudnorm=I=-14:TP=-1.5:LRA=11[a]")
        else:
            audio_graph = f"{vo};[vo]loudnorm=I=-14:TP=-1.5:LRA=11[a]"
        use_captions = plan.get("captions", True)
        use_badges = plan.get("badges", True)
        use_banner = plan.get("banner", True)
        calm = plan.get("calm", True)
        capcut = plan.get("captionStyle") == "capcut"  # the owner adds the captions in CapCut: no captions or banners from here, and the animations move up
        has_anims = any(p.get("anims") for p in parts)
        title = str(plan.get("title") or "")
        starts = [sum(targets[:i]) for i in range(len(targets))]
        taps = tap_events(parts, starts, targets, all_marks, w, h)
        burn = use_captions or use_badges or bool(title) or bool(taps) or has_anims or any(p.get("caps") for p in parts) or (use_banner and any(p.get("caption") for p in parts))
        if burn:
            timed = [{"label": parts[i].get("label", ""), "start": starts[i], "end": starts[i] + targets[i], "marks": all_marks[i], "caption": parts[i].get("caption", ""), "anims": parts[i].get("anims", []), "caps": parts[i].get("caps", ""), "side": bool(parts[i].get("shots"))} for i in range(len(parts))]
            (work / "captions.ass").write_text(captions_mod.build_ass(timed, (w, h), title=title, captions=use_captions, badges=use_badges, style="classic" if capcut else str(plan.get("captionStyle", "classic")), taps=taps, banner=use_banner, calm=calm, layout="capcut" if capcut else ""), encoding="utf-8")
            fonts = work / "fonts"
            fonts.mkdir()
            for f in FONT_DIR.glob("*.ttf"):
                shutil.copy(f, fonts / f.name)
            # relative file names, run inside the work folder: no drive letters or colons in the filter text (Windows-safe)
            vgraph = "[0:v]ass=captions.ass:fontsdir=fonts[vout];"
            vcodec = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p"]
        else:
            vgraph = "[0:v]null[vout];"
            vcodec = ["-c:v", "copy"]
        if not burn:
            vgraph = ""
        graph = vgraph + audio_graph
        vmap = "[vout]" if burn else "0:v"
        progress(90, "Adding captions and encoding" if burn else "Joining everything")
        run(ff(*cmd_in, "-filter_complex", graph, "-map", vmap, "-map", "[a]", *vcodec, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", str(out)), "Joining the parts", cwd=work)
        total = probe(str(out))["duration"]
        progress(98, "Done")
        return {"file": out, "seconds": total, "parts": results, "size": (w, h)}
    finally:
        shutil.rmtree(work, ignore_errors=True)
