"""captions.py: big word-by-word captions, step numbers and a title, as an ASS subtitle file that ffmpeg burns into the video.

Everything is timed from the voice itself (each sentence's start and end), so no speech recognition is needed and the
captions always match the voice-over exactly. The font (Anton, SIL Open Font License) ships in assets/fonts, so the look
is the same on every computer.
"""
from __future__ import annotations

import re

YELLOW = "&H0000D7FF&"  # ASS colours are &HBBGGRR&
WHITE = "&H00FFFFFF&"
ORANGE = "&H003D8AFF"
GREEN = "&H0050E050&"
PINK = "&H00C060FF&"
RED = "&H003030FF&"
SPICY_COLOURS = [YELLOW, GREEN, PINK, ORANGE + "&"]
# words that get the loud red colour and a bigger pop in the spicy style (plus any number)
PUNCH = {"never", "free", "stop", "secret", "hours", "hour", "best", "worst", "only", "no", "not", "zero", "everything", "nothing", "fast", "easy", "lazy", "crazy", "insane", "now", "save", "delete", "wow", "love", "hate", "mistake", "money", "viral"}
MAX_CHUNK_CHARS = 16
MAX_CHUNK_WORDS = 3
FONT = "Anton"


def ass_time(seconds: float) -> str:
    cs = max(0, int(round(seconds * 100)))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def safe(text: str) -> str:
    """Text for ASS: no override codes can be smuggled in ({...}, backslashes) and no line breaks."""
    return re.sub(r"\s+", " ", str(text).replace("{", "(").replace("}", ")").replace("\\", "/")).strip()


def clean_word(w: str) -> str:
    return re.sub(r"^[\"'(\[]+|[.,;:\"')\]]+$", "", w)


def words_with_times(marks: list[dict], offset: float) -> list[dict]:
    """[{text, start, end}] for every word. A sentence's time is shared out by how long each word is."""
    out = []
    for m in marks:
        ws = [w for w in m["text"].split() if clean_word(w)]
        if not ws:
            continue
        weights = [len(clean_word(w)) + 1 for w in ws]
        span, at, total = m["end"] - m["start"], m["start"], float(sum(weights))
        for w, wt in zip(ws, weights):
            d = span * wt / total
            out.append({"text": clean_word(w), "start": offset + at, "end": offset + at + d})
            at += d
    return out


def chunks(words: list[dict], max_words: int = MAX_CHUNK_WORDS, max_chars: int = MAX_CHUNK_CHARS) -> list[list[dict]]:
    """Two or three words at a time (short enough to read at a glance)."""
    out: list[list[dict]] = []
    cur: list[dict] = []
    for w in words:
        trial = " ".join(x["text"] for x in cur + [w])
        if cur and (len(cur) >= max_words or len(trial) > max_chars):
            out.append(cur)
            cur = []
        cur.append(w)
        if re.search(r"[.!?]$", w["text"]) and len(cur) >= 2:  # a sentence ending closes the chunk
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return out


def step_numbers(labels: list[str]) -> tuple[list[int | None], int]:
    """A part whose label starts with a number ("1. Power on", "3b. Payoff") is that step. Returns (step per part, how many steps)."""
    steps = []
    for lab in labels:
        m = re.match(r"\s*(\d{1,2})[a-z]?\b", str(lab), re.I)
        steps.append(int(m.group(1)) if m else None)
    return steps, max([s for s in steps if s] or [0])


def is_punch(word: str) -> bool:
    t = clean_word(word).lower()
    return t in PUNCH or bool(re.search(r"\d", t))


def build_ass(parts: list[dict], size: tuple[int, int], title: str = "", captions: bool = True, badges: bool = True, style: str = "classic") -> str:
    """parts: [{label, start, end, marks}] with times in the final video (seconds). style: "classic" or "spicy" (bigger, one or two words at a
    time, each word pops in a new colour, and words like never/free/hours/numbers are shown in loud red)."""
    w, h = size
    vertical = h > w
    spicy = style == "spicy"
    cap_size = int(min(w, h) * (0.135 if spicy else 0.105))  # sized by the short side, so a wide frame does not get giant letters
    cap_margin = int(h * (0.30 if vertical else 0.14))
    top_margin = int(h * (0.10 if vertical else 0.06))
    badge_margin = top_margin + (int(cap_size * 1.35) if title else 0)  # below the title, not behind it
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {w}
PlayResY: {h}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{FONT},{cap_size},{WHITE},{WHITE},&H00000000,&H80000000,0,0,0,0,100,100,1,0,1,{max(8, cap_size // 9) if spicy else max(6, cap_size // 14)},{5 if spicy else 2},2,40,40,{cap_margin},1
Style: Badge,{FONT},{int(cap_size * 0.55)},&H00101010,&H00101010,{ORANGE},&H00000000,0,0,0,0,100,100,2,0,3,14,0,8,40,40,{top_margin},1
Style: Title,{FONT},{int(cap_size * 1.05)},{YELLOW},{YELLOW},&H00000000,&H80000000,0,0,0,0,100,100,2,0,1,{max(8, cap_size // 10)},3,8,40,40,{top_margin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines: list[str] = []
    all_chunks: list[list[dict]] = []
    steps, total = step_numbers([p.get("label", "") for p in parts])
    for i, p in enumerate(parts):
        if title and i == 0:
            lines.append(f"Dialogue: 2,{ass_time(p['start'])},{ass_time(p['end'])},Title,,0,0,0,,{{\\fad(120,250)\\fscx125\\fscy125\\t(0,160,\\fscx100\\fscy100)}}{safe(title).upper()}")
        if badges and steps[i]:
            mv = badge_margin if (title and i == 0) else 0  # under the title while the title is up (0 = the style's own margin)
            lines.append(f"Dialogue: 1,{ass_time(p['start'])},{ass_time(p['end'])},Badge,,0,0,{mv},,{{\\fad(100,100)}}STEP {steps[i]}/{total}" if total > 1 else f"Dialogue: 1,{ass_time(p['start'])},{ass_time(p['end'])},Badge,,0,0,{mv},,STEP {steps[i]}")
        if not captions:
            continue
        for chunk in chunks(words_with_times(p.get("marks", []), p["start"]), 2 if spicy else MAX_CHUNK_WORDS, 12 if spicy else MAX_CHUNK_CHARS):
            all_chunks.append(chunk)
    # one caption at a time: the last word of a chunk stays up until the next chunk starts (but never longer than a moment)
    for ci, chunk in enumerate(all_chunks):
        next_start = all_chunks[ci + 1][0]["start"] if ci + 1 < len(all_chunks) else None
        for j, cur in enumerate(chunk):
            if j + 1 < len(chunk):
                end = chunk[j + 1]["start"]
            else:
                end = max(cur["end"], cur["start"] + 0.2) + 0.25
                if next_start is not None:
                    end = min(end, next_start)
            if spicy:
                colour = RED if is_punch(cur["text"]) else SPICY_COLOURS[(ci + j) % len(SPICY_COLOURS)]
                big = 125 if is_punch(cur["text"]) else 112
                shown = " ".join((f"{{\\c{colour}\\fscx{big}\\fscy{big}\\t(0,110,\\fscx100\\fscy100)}}{safe(x['text']).upper()}{{\\c{WHITE}\\fscx100\\fscy100}}" if k == j else safe(x["text"]).upper()) for k, x in enumerate(chunk))
                pop = f"{{\\fscx75\\fscy75\\t(0,100,\\fscx100\\fscy100)}}" if j == 0 else ""
            else:
                shown = " ".join((f"{{\\c{YELLOW}}}{safe(x['text']).upper()}{{\\c{WHITE}}}" if k == j else safe(x["text"]).upper()) for k, x in enumerate(chunk))
                pop = "{\\fscx108\\fscy108\\t(0,90,\\fscx100\\fscy100)}" if j == 0 else ""
            lines.append(f"Dialogue: 0,{ass_time(cur['start'])},{ass_time(end)},Cap,,0,0,0,,{pop}{shown}")
    return head + "\n".join(lines) + "\n"
