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


STOP = set("a an the and or but so if then than that this these those is are was were be been am do does did have has had i me my we our you your he she it its they them their to of in on at for with from by as not no yes just very really also too can will would should could there here what when where which who how all any some more most about into out up down over under again".split()) - PUNCH


def key_words(words: list[dict]) -> list[dict]:
    """Only the words worth showing: loud words, numbers and long meaningful words, never closer together than half a second."""
    out: list[dict] = []
    for w in words:
        t = w["text"].lower()
        if t in STOP or len(t) < 3 and not re.search(r"\d", t):
            continue
        if not (is_punch(t) or len(t) >= 7):
            continue
        if out and w["start"] < out[-1]["start"] + 0.5:
            continue
        out.append(w)
    return out


CIRCLE = "m 40 0 b 62 0 80 18 80 40 b 80 62 62 80 40 80 b 18 80 0 62 0 40 b 0 18 18 0 40 0"  # 80 wide, drawn from 0 so the centre is its middle


def tap_lines(taps: list[dict]) -> list[str]:
    """A finger tap on the screen: a ring that grows and fades, with a small dot that presses in. taps: [{t, x, y}] in the final video (seconds, pixels)."""
    out = []
    for tp in taps:
        x, y = int(tp["x"]), int(tp["y"])
        a, b = ass_time(tp["t"]), ass_time(tp["t"] + 0.55)
        out.append(f"Dialogue: 3,{a},{b},Cap,,0,0,0,,{{\\an5\\pos({x},{y})\\org({x},{y})\\p1\\1a&HFF&\\3c{YELLOW}\\bord7\\shad0\\fscx40\\fscy40\\t(0,480,\\fscx130\\fscy130)\\fad(0,480)}}{CIRCLE}")
        out.append(f"Dialogue: 3,{a},{b},Cap,,0,0,0,,{{\\an5\\pos({x},{y})\\org({x},{y})\\p1\\1c{YELLOW}\\1a&H30&\\3c&HFFFFFF&\\bord3\\shad0\\fscx34\\fscy34\\t(0,160,\\fscx22\\fscy22)\\fad(30,300)}}{CIRCLE}")
    return out


def fit_title(title: str, w: int, h: int, size: int) -> tuple[str, int, int]:
    """(title text with \\N line breaks, font size, number of lines): a long title is broken into two lines (one in a wide frame) and made smaller until it fits."""
    text = safe(title).upper()
    if not text:
        return "", size, 0
    limit = 2 if h > w else 1
    s = size
    while True:
        wrapped = wrap_banner(text, max(6, int(w * 0.88 / (s * 0.43))))
        n = wrapped.count("\\N") + 1
        if n <= limit or s <= size * 0.5:
            return wrapped, int(s), n
        s *= 0.94


def wrap_banner(text: str, max_chars: int) -> str:
    """Breaks a highlighted caption into lines that fit the frame (the ASS file does not wrap by itself)."""
    lines: list[str] = []
    cur = ""
    for word in text.split():
        if cur and len(cur) + 1 + len(word) > max_chars:
            lines.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}".strip()
    lines.append(cur)
    return "\\N".join(lines)


def build_ass(parts: list[dict], size: tuple[int, int], title: str = "", captions: bool = True, badges: bool = True, style: str = "classic", taps: list[dict] | None = None, banner: bool = True, calm: bool = True, layout: str = "") -> str:
    """parts: [{label, start, end, marks}] with times in the final video (seconds). style: "classic" or "spicy" (bigger, one or two words at a
    time, each word pops in a new colour, and words like never/free/hours/numbers are shown in loud red). banner: show the parts' own
    highlighted captions. calm: a part with an animation only gets key words as captions, so the animation can be seen. layout "capcut": the
    animations move up so the bottom is free for captions added later in CapCut (and the caller turns captions and banners off)."""
    w, h = size
    vertical = h > w
    modes = {p.get("caps") for p in parts if p.get("caps")}  # a part can choose its own caption style with `+ Caps spicy`
    spicy = style in ("spicy", "keywords") or bool(modes & {"spicy", "keywords"})
    keywords = style == "keywords" or "keywords" in modes
    cap_size = int(min(w, h) * (0.17 if keywords else 0.135 if spicy else 0.105))  # sized by the short side, so a wide frame does not get giant letters
    cap_margin = int(h * (0.30 if vertical else 0.14))
    top_margin = int(h * (0.10 if vertical else 0.06))
    title_text, title_size, title_lines = fit_title(title, w, h, int(cap_size * 1.05))
    title_h = int(title_lines * title_size * 1.1) if title_text else 0
    hi_size = int(cap_size * 0.78)
    hi_margin = int(h * (0.23 if vertical else 0.17))
    banner_mv = max(hi_margin, top_margin + title_h + int(h * 0.015))  # while the title is up, the banner sits below it
    hi_chars = max(8, int(w * 0.80 / (hi_size * 0.45)))  # how many letters fit on one line of the highlighted caption
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {w}
PlayResY: {h}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{FONT},{cap_size},{WHITE},{WHITE},&H00000000,&H80000000,0,0,0,0,100,100,1,0,1,{max(8, cap_size // 9) if spicy else max(6, cap_size // 14)},{5 if spicy else 2},2,40,40,{cap_margin},1
Style: Hi,{FONT},{hi_size},&H00101010,&H00101010,{YELLOW},&H00000000,0,0,0,0,100,100,1,0,3,{max(10, hi_size // 7)},0,8,40,40,{hi_margin},1
Style: Title,{FONT},{int(cap_size * 1.05)},{YELLOW},{YELLOW},&H00000000,&H80000000,0,0,0,0,100,100,2,0,1,{max(8, cap_size // 10)},3,8,40,40,{top_margin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines: list[str] = []
    all_chunks: list[list[dict]] = []
    steps, total = step_numbers([p.get("label", "") for p in parts])
    for i, p in enumerate(parts):
        if title_text and i == 0:
            lines.append(f"Dialogue: 2,{ass_time(p['start'])},{ass_time(p['end'])},Title,,0,0,0,,{{\\fs{title_size}\\fad(120,250)\\fscx125\\fscy125\\t(0,160,\\fscx100\\fscy100)}}{title_text}")
        own_text = safe(p.get("caption", "")).upper()
        if own_text and banner:  # the owner's own words for this part: a highlighted banner near the top; the spoken words are still captioned below
            end = min(p["end"] - 0.05, p["start"] + 3.6)
            lines.append(f"Dialogue: 2,{ass_time(p['start'] + 0.25)},{ass_time(end)},Hi,,0,0,{banner_mv if (title_text and i == 0) else 0},,{{\\fad(80,220)\\fscx70\\fscy70\\t(0,140,\\fscx106\\fscy106)\\t(140,260,\\fscx100\\fscy100)}}{wrap_banner(own_text, hi_chars)}")
        mode = p.get("caps") or (("classic" if style == "classic" else style) if captions else "")  # the spoken words of this part: "", classic, spicy or keywords
        if not mode:
            continue
        if mode == "keywords" or (calm and p.get("anims") and not p.get("caps")):  # key words only: all over the whole video, or while an animation is playing
            for ki, kw in enumerate(key_words(words_with_times(p.get("marks", []), p["start"]))):
                colour = RED if is_punch(kw["text"]) else SPICY_COLOURS[ki % len(SPICY_COLOURS)]
                end = min(p["end"], max(kw["end"], kw["start"] + 0.7) + 0.35)
                lines.append(f"Dialogue: 0,{ass_time(kw['start'])},{ass_time(end)},Cap,,0,0,0,,{{\\c{colour}\\fscx60\\fscy60\\t(0,120,\\fscx110\\fscy110)\\t(120,220,\\fscx100\\fscy100)}}{safe(kw['text']).upper()}")
            continue
        for chunk in chunks(words_with_times(p.get("marks", []), p["start"]), 2 if mode == "spicy" else MAX_CHUNK_WORDS, 12 if mode == "spicy" else MAX_CHUNK_CHARS):
            all_chunks.append((chunk, mode))
    # one caption at a time: the last word of a chunk stays up until the next chunk starts (but never longer than a moment)
    for ci, (chunk, pmode) in enumerate(all_chunks):
        next_start = all_chunks[ci + 1][0][0]["start"] if ci + 1 < len(all_chunks) else None
        for j, cur in enumerate(chunk):
            if j + 1 < len(chunk):
                end = chunk[j + 1]["start"]
            else:
                end = max(cur["end"], cur["start"] + 0.2) + 0.25
                if next_start is not None:
                    end = min(end, next_start)
            if pmode == "spicy":
                colour = RED if is_punch(cur["text"]) else SPICY_COLOURS[(ci + j) % len(SPICY_COLOURS)]
                big = 125 if is_punch(cur["text"]) else 112
                shown = " ".join((f"{{\\c{colour}\\fscx{big}\\fscy{big}\\t(0,110,\\fscx100\\fscy100)}}{safe(x['text']).upper()}{{\\c{WHITE}\\fscx100\\fscy100}}" if k == j else safe(x["text"]).upper()) for k, x in enumerate(chunk))
                pop = f"{{\\fscx75\\fscy75\\t(0,100,\\fscx100\\fscy100)}}" if j == 0 else ""
            else:
                shown = " ".join((f"{{\\c{YELLOW}}}{safe(x['text']).upper()}{{\\c{WHITE}}}" if k == j else safe(x["text"]).upper()) for k, x in enumerate(chunk))
                pop = "{\\fscx108\\fscy108\\t(0,90,\\fscx100\\fscy100)}" if j == 0 else ""
            lines.append(f"Dialogue: 0,{ass_time(cur['start'])},{ass_time(end)},Cap,,0,0,0,,{pop}{shown}")
    if badges:
        from anims import step_bar
        lines += step_bar(parts, size, total, steps, title_h, top_margin)
    from anims import events as anim_events
    for p in parts:
        state: dict = {}  # shared by the animations of one part, so its small icons take turns
        for name in p.get("anims", []):
            lines += anim_events(name, p["start"], p["end"], size, words_with_times(p.get("marks", []), p["start"]), bool(p.get("side")), layout, state)
    lines += tap_lines(taps or [])
    return head + "\n".join(lines) + "\n"
