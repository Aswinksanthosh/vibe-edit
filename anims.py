"""anims.py: small explainer animations and icons, drawn as ASS vector shapes (burned in by ffmpeg together with the captions).

A part of the plan can ask for them with `+ Anim dashcam` (see phone/src/plan.mjs):
  dashcam  a second progress bar: the gameplay timeline, the paddle press, the LAST MINUTE lighting up and flying into a saved clip
  flow     the routine as icons that pop in one by one: play, record, save, upload, delete
  pull     the update button: new code travels from GitHub to the laptop (git pull)
  rec / save / upload / delete   one icon with a small animation

Everything is plain vector drawing: no pictures, no downloads, no fonts beyond the bundled one. Text goes through captions.safe().
Times are in the final video (seconds); shapes are drawn on a 100x100 canvas and scaled, so they look the same at any size.
"""
from __future__ import annotations

import captions as C

NAMES = ("dashcam", "flow", "pull", "rec", "save", "upload", "delete", "replay", "paddle")

DARK = "&H00141414&"
PANEL = "&H00241A12&"
GREY = "&H00504236&"
LIGHT = "&H00D8C8B0&"
GOLD = C.YELLOW
WHITE = C.WHITE
RED = "&H002828E8&"
NV_GREEN = "&H0000B976&"  # NVIDIA green (#76B900), as &HBBGGRR&
OK_GREEN = "&H0050D060&"

SPECK = "m 0 0 l 0.3 0 l 0.3 0.3 l 0 0.3 m 99.7 99.7 l 100 99.7 l 100 100 l 99.7 100"  # invisible corners: the drawing's box is always exactly 100x100


def circ(cx: float, cy: float, r: float) -> str:
    k = 0.5523 * r
    return (f"m {cx:g} {cy - r:g} b {cx + k:.1f} {cy - r:g} {cx + r:g} {cy - k:.1f} {cx + r:g} {cy:g} b {cx + r:g} {cy + k:.1f} {cx + k:.1f} {cy + r:g} {cx:g} {cy + r:g} "
            f"b {cx - k:.1f} {cy + r:g} {cx - r:g} {cy + k:.1f} {cx - r:g} {cy:g} b {cx - r:g} {cy - k:.1f} {cx - k:.1f} {cy - r:g} {cx:g} {cy - r:g}")


def poly(*pts: tuple[float, float]) -> str:
    return "m " + " l ".join(f"{x:g} {y:g}" for x, y in pts)


def rect(x: float, y: float, w: float, h: float) -> str:
    return poly((x, y), (x + w, y), (x + w, y + h), (x, y + h))


def arc_ring(cx: float, cy: float, r_out: float, r_in: float, a0: float, a1: float, steps: int = 20) -> str:
    """A thick arc (a ring with a gap), as a polygon: angles in degrees, 0 = right, going clockwise on screen."""
    import math
    pts = [(cx + r_out * math.cos(math.radians(a0 + (a1 - a0) * i / steps)), cy + r_out * math.sin(math.radians(a0 + (a1 - a0) * i / steps))) for i in range(steps + 1)]
    pts += [(cx + r_in * math.cos(math.radians(a1 - (a1 - a0) * i / steps)), cy + r_in * math.sin(math.radians(a1 - (a1 - a0) * i / steps))) for i in range(steps + 1)]
    return poly(*[(round(x, 1), round(y, 1)) for x, y in pts])


PLATE = circ(50, 50, 50)
# glyph = [(path, "dark" | "plate" | "white")], drawn on the plate in this order
GLYPHS: dict[str, list[tuple[str, str]]] = {
    "play": [(poly((28, 38), (72, 38), (84, 64), (80, 70), (70, 68), (63, 58), (37, 58), (30, 68), (20, 70), (16, 64)), "dark"),
             (rect(29, 46, 12, 4) + " " + rect(33, 42, 4, 12) + " " + circ(62, 46, 2.8) + " " + circ(69, 51, 2.8), "plate")],
    "rec": [(circ(50, 50, 22), "white")],
    "save": [(poly((42, 16), (58, 16), (58, 46), (72, 46), (50, 68), (28, 46), (42, 46)) + " " + rect(20, 74, 60, 11), "dark")],
    "upload": [(circ(36, 58, 12) + " " + circ(52, 48, 16) + " " + circ(68, 58, 11) + " " + rect(36, 58, 32, 12), "dark"),
               (poly((50, 38), (64, 52), (55, 52), (55, 68), (45, 68), (45, 52), (36, 52)), "plate")],
    "delete": [(rect(22, 30, 56, 7) + " " + rect(40, 21, 20, 9) + " " + poly((28, 41), (72, 41), (67, 82), (33, 82)), "dark"),
               (rect(40, 49, 4, 26) + " " + rect(48, 49, 4, 26) + " " + rect(56, 49, 4, 26), "plate")],
    "check": [(poly((22, 52), (33, 41), (45, 53), (68, 28), (79, 39), (45, 75)), "dark")],
    "blank": [],
    "power": [(arc_ring(50, 54, 28, 20, -55, 235) + " " + rect(46, 16, 8, 36), "dark")],
    "phone": [(rect(33, 14, 34, 72), "dark"), (rect(38, 22, 24, 48) + " " + circ(50, 78, 3.2), "plate")],
    "sync": [(arc_ring(50, 50, 28, 20, 200, 340) + " " + poly((70, 20), (84, 38), (58, 40)) + " " + arc_ring(50, 50, 28, 20, 20, 160) + " " + poly((30, 80), (16, 62), (42, 60)), "dark")],
    "cloud": [(circ(36, 58, 14) + " " + circ(54, 46, 19) + " " + circ(70, 58, 13) + " " + rect(36, 58, 34, 14), "dark")],
    "laptop": [(rect(22, 24, 56, 38) + " " + poly((12, 68), (88, 68), (80, 79), (20, 79)), "dark"),
               (rect(28, 30, 44, 26), "plate")],
}
CHEVRON = poly((22, 14), (46, 14), (78, 50), (46, 86), (22, 86), (54, 50))


def _t(seconds: float) -> str:
    return C.ass_time(seconds)


def _line(layer: int, a: float, b: float, text: str) -> str:
    return f"Dialogue: {layer},{_t(a)},{_t(b)},Cap,,0,0,0,,{text}"


def _fill(path: str, x: float, y: float, a: float, b: float, colour: str, tags: str = "", layer: int = 3, an: int = 7) -> str:
    """A shape whose box starts at (0,0); an=7 puts that corner at (x, y), an=5 puts the middle there."""
    pos = "" if "\\move(" in tags else f"\\pos({x:.0f},{y:.0f})"  # a \\move replaces the \\pos (with both, the first one wins)
    return _line(layer, a, b, f"{{\\an{an}{pos}\\p1\\1c{colour}\\bord0\\shad0{tags}}}{path}")


def _text(txt: str, x: float, y: float, size: float, colour: str, a: float, b: float, tags: str = "", an: int = 5, layer: int = 4) -> str:
    return _line(layer, a, b, f"{{\\an{an}\\pos({x:.0f},{y:.0f})\\fs{size:.0f}\\bord{max(2, size / 14):.0f}\\shad0\\c{colour}{tags}}}{C.safe(txt).upper()}")


def _scale(size: float, extra: str = "") -> str:
    return f"\\fscx{size:.0f}\\fscy{size:.0f}{extra}"


def icon(name: str, cx: float, cy: float, size: float, a: float, b: float, plate: str = GOLD, tags: str = "", pop: bool = True, layer: int = 3) -> list[str]:
    """A round plate with a glyph, `size` px wide, popping in with a small overshoot. `tags` (e.g. a \\move or \\frz shake) goes on every piece."""
    grow = f"\\fscx0\\fscy0\\t(0,170,\\fscx{size * 1.18:.0f}\\fscy{size * 1.18:.0f})\\t(170,290,\\fscx{size:.0f}\\fscy{size:.0f})" if pop else _scale(size)
    out = [_fill(PLATE, cx, cy, a, b, plate, grow + tags, layer, an=5)]
    for path, who in GLYPHS[name]:
        colour = {"dark": DARK, "plate": plate, "white": WHITE}[who]
        out.append(_fill(path + " " + SPECK, cx, cy, a, b, colour, grow + tags, layer + 1, an=5))
    return out


def _word_time(words: list[dict], keys: tuple[str, ...], default: float, after: float = 0.0) -> float:
    for w in words:
        if C.clean_word(w["text"]).lower() in keys and w["start"] >= after:
            return w["start"]
    return default


def zone(w: int, h: int, side: bool = False, layout: str = "") -> tuple[float, float, float, float]:
    """(centre x, centre y, width, height) of the area the explainers use: under the captions in a tall video; between the banner and the captions in a wide one. Layout "capcut" moves it up, so the bottom stays free for CapCut captions."""
    if layout == "capcut":
        width = w * (0.62 if side and w > h else 0.90 if h > w else 0.80)
        return ((width / 2 + w * 0.04) if side and w > h else w / 2), h * (0.31 if h > w else 0.30), width, h * 0.20
    if h > w:
        return w / 2, h * 0.825, w * 0.90, h * 0.20
    width = w * (0.62 if side else 0.80)
    return (width / 2 + w * 0.04) if side else w / 2, h * 0.55, width, h * 0.26


def _arrow_blink(x: float, y: float, r: float, a: float, b: float) -> list[str]:
    out, t = [], a
    while t < b - 0.05:  # a red dot that blinks once a second
        out.append(_fill(circ(r, r, r), x - r, y - r, t, min(b, t + 0.55), RED, layer=4))
        t += 1.0
    return out


def flash(t: float, w: int, h: int) -> list[str]:
    """A quick white flash over the whole picture: something just happened."""
    return [_fill(rect(0, 0, w, h), 0, 0, t, t + 0.3, WHITE, "\\1a&H60&\\fad(0,300)", layer=8)]


def dashcam(s: float, e: float, w: int, h: int, words: list[dict], side: bool = False, layout: str = "") -> list[str]:
    """The second progress bar: gameplay keeps recording (the bar fills), a paddle press lights up only the last minute, and that minute becomes a saved clip."""
    cx, cy, zw, zh = zone(w, h, side, layout)
    x0, y0 = cx - zw / 2, cy - zh / 2
    d = e - s
    out: list[str] = []
    end = e - 0.1
    out.append(_fill(rect(0, 0, zw, zh), x0, y0, s + 0.1, end, PANEL, "\\1a&H38&\\fad(250,250)", layer=2))
    out.append(_text("Instant replay", x0 + zw * 0.04, y0 + zh * 0.13, zh * 0.13, WHITE, s + 0.2, end, "\\fad(250,250)", an=4))
    tag_w, tag_h = zw * 0.30, zh * 0.17  # "Needs NVIDIA": NVIDIA's instant replay only works on NVIDIA graphics cards
    out.append(_fill(rect(0, 0, tag_w, tag_h), x0 + zw * 0.96 - tag_w, y0 + zh * 0.05, s + 0.25, end, NV_GREEN, "\\fad(250,250)", layer=3))
    out.append(_text("Needs NVIDIA", x0 + zw * 0.96 - tag_w / 2, y0 + zh * 0.05 + tag_h / 2, zh * 0.115, DARK, s + 0.25, end, "\\bord0\\fad(250,250)"))
    bx, bw, by, bh = x0 + zw * 0.05, zw * 0.90, y0 + zh * 0.42, zh * 0.15
    out.append(_fill(rect(0, 0, bw, bh), bx, by, s + 0.2, end, GREY, "\\fad(250,250)", layer=3))
    t0, t1 = s + 0.5, max(s + 0.9, e - 0.5)
    xe = bx + bw * 0.86
    ms = int((t1 - t0) * 1000)
    out.append(_fill(rect(0, 0, bw, bh), bx, by, t0, end, LIGHT, f"\\clip({bx:.0f},{by:.0f},{bx:.0f},{by + bh:.0f})\\t(0,{ms},\\clip({bx:.0f},{by:.0f},{xe:.0f},{by + bh:.0f}))", layer=3))
    out.append(_fill(circ(14, 14, 14), bx, by + bh / 2 - 14, t0, end, WHITE, f"\\move({bx:.0f},{by + bh / 2 - 14:.0f},{xe - 14:.0f},{by + bh / 2 - 14:.0f},0,{ms})", layer=5, an=7))
    out += _arrow_blink(x0 + zw * 0.06, y0 + zh * 0.33, zh * 0.035, t0, t1)
    out.append(_text("REC", x0 + zw * 0.09, y0 + zh * 0.33, zh * 0.10, WHITE, t0, t1, "", an=4))
    # the paddle press: the playhead's place at that moment, and the last minute behind it
    tp = _word_time(words, ("save", "saves", "saved", "press"), s + d * 0.5, after=s + d * 0.2)
    tp = min(max(tp, s + d * 0.3), s + d * 0.62)
    xp = bx + (xe - bx) * (tp - t0) / (t1 - t0)
    win = bw * 0.30
    xw = max(bx, xp - win)
    ww = xp - xw
    yb2, hb2 = by - zh * 0.04, bh + zh * 0.08
    # the highlighted last minute STAYS on the bar until the part ends, with "1 minute" written above it
    out.append(_fill(rect(0, 0, ww, hb2), xw, yb2, tp, end, GOLD, f"\\clip({xp:.0f},{yb2:.0f},{xp:.0f},{yb2 + hb2:.0f})\\t(0,420,\\clip({xw:.0f},{yb2:.0f},{xp:.0f},{yb2 + hb2:.0f}))", layer=4))
    out.append(_text("1 minute", (xw + xp) / 2, by - zh * 0.18, zh * 0.17, GOLD, tp + 0.15, end, "\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)\\fad(60,0)"))
    px, py, ps = x0 + zw * 0.12, y0 + zh * 0.80, zh * 0.36
    gone = end  # the paddle icon stays to the end of the part, like the highlighted minute
    out += icon("play", px, py, ps, tp - 0.35, gone)
    out.append(_fill(circ(50, 50, 50), px, py, tp, tp + 0.5, WHITE, f"\\1a&HFF&\\3c{GOLD}\\bord6{_scale(ps * 0.9)}\\t(0,480,{_scale(ps * 1.7)})\\fad(0,480)", layer=6, an=5))
    out.append(_text("Back paddle = save", px + ps * 0.62, py, zh * 0.15, WHITE, tp - 0.25, gone, "\\fad(120,200)", an=4))
    out += flash(tp, w, h)
    out.append(_text("Saved!", x0 + zw * 0.5, y0 - zh * 0.18, zh * 0.34, GOLD, tp, tp + 1.6, "\\fscx60\\fscy60\\t(0,140,\\fscx118\\fscy118)\\t(140,260,\\fscx100\\fscy100)\\fad(0,350)", layer=7))
    chip_w, chip_h = zw * 0.15, zh * 0.2
    ccx, ccy = x0 + zw * 0.84, y0 + zh * 0.80
    ct = min(tp + 1.4, end - 0.6)
    out.append(_fill(rect(0, 0, chip_w, chip_h), ccx, ccy, ct, end, GOLD, "\\fscx70\\fscy70\\t(0,150,\\fscx108\\fscy108)\\t(150,260,\\fscx100\\fscy100)\\fad(0,250)", layer=4, an=5))
    out += icon("check", ccx, ccy, chip_h * 0.95, ct + 0.1, end, plate=GOLD, layer=5)
    out.append(_text("Saved clip", ccx, ccy + chip_h * 0.95, zh * 0.1, GOLD, ct + 0.15, end, "\\fad(120,250)"))
    return out


FLOW = (("play", "Play", ("play", "playing", "gameplay", "game")), ("rec", "Record", ("record", "recording", "replay")),
        ("save", "Save", ("save", "saves", "sync")), ("upload", "Upload", ("upload", "uploads")), ("delete", "Delete", ("delete", "deleted", "power", "off")))


def flow(s: float, e: float, w: int, h: int, words: list[dict], side: bool = False, layout: str = "") -> list[str]:
    """The routine as five icons that pop in one by one, on the word that names each (or evenly spread if the voice does not say them)."""
    cx, cy, zw, zh = zone(w, h, side, layout)
    x0 = cx - zw / 2
    d = e - s
    size = min(zh * 0.52, zw / 5 * 0.7)
    out: list[str] = []
    last = s + 0.2
    for i, (name, label, keys) in enumerate(FLOW):
        t = _word_time(words, keys, s + d * (0.1 + 0.15 * i), after=s)
        t = max(t, last + 0.3) if i else max(t, s + 0.2)
        t = min(t, e - 0.6)
        last = t
        x = x0 + zw * (i + 0.5) / 5
        plate = RED if name == "rec" else GOLD
        out += icon(name, x, cy - zh * 0.08, size, t, e - 0.1, plate=plate)
        out.append(_fill(circ(50, 50, 50), x, cy - zh * 0.08, t, t + 0.5, WHITE, f"\\1a&HFF&\\3c{GOLD}\\bord5{_scale(size * 0.9)}\\t(0,480,{_scale(size * 1.5)})\\fad(0,480)", layer=6, an=5))
        out.append(_text(label, x, cy + zh * 0.30, zh * 0.14, WHITE, t + 0.1, e - 0.1, "\\fscx70\\fscy70\\t(0,150,\\fscx100\\fscy100)\\fad(60,0)"))
        if i < len(FLOW) - 1:
            ax = x0 + zw * (i + 1) / 5
            out.append(_fill(CHEVRON, ax, cy - zh * 0.08, t + 0.2, e - 0.1, GREY, f"{_scale(zh * 0.14)}\\fad(150,0)", layer=3, an=5))
    return out


def pull(s: float, e: float, w: int, h: int, words: list[dict], side: bool = False, layout: str = "") -> list[str]:
    """git pull: new code travels from GitHub (the cloud) to the laptop, which then shows a check."""
    cx, cy, zw, zh = zone(w, h, side, layout)
    x0 = cx - zw / 2
    d = e - s
    size = zh * 0.5
    xa, xb = x0 + zw * 0.16, x0 + zw * 0.84
    arrive = s + max(1.4, d * 0.55)
    out = [_fill(rect(0, 0, zw, zh), x0, cy - zh / 2, s + 0.1, e - 0.1, PANEL, "\\1a&H38&\\fad(250,250)", layer=2)]
    out += icon("cloud", xa, cy - zh * 0.05, size, s + 0.2, e - 0.1)
    out += icon("laptop", xb, cy - zh * 0.05, size, s + 0.3, e - 0.1)
    out.append(_text("GitHub", xa, cy + zh * 0.33, zh * 0.12, WHITE, s + 0.3, e - 0.1, "\\fad(100,0)"))
    out.append(_text("Laptop", xb, cy + zh * 0.33, zh * 0.12, WHITE, s + 0.3, e - 0.1, "\\fad(100,0)"))
    out.append(_text("Git pull", cx, cy - zh * 0.38, zh * 0.14, GOLD, s + 0.4, e - 0.1, "\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)\\fad(60,0)"))
    pa, pb = xa + size * 0.8, xb - size * 0.8
    k = 0
    t = s + 0.7
    while t + 0.9 < arrive:  # chevrons keep flowing from the cloud to the laptop until the code has arrived
        out.append(_fill(CHEVRON, pa, cy - zh * 0.05, t, t + 0.9, GOLD, f"{_scale(zh * 0.16)}\\move({pa:.0f},{cy - zh * 0.05:.0f},{pb:.0f},{cy - zh * 0.05:.0f},0,900)\\fad(120,200)", layer=5, an=5))
        t += 0.35
        k += 1
    out += icon("check", xb, cy - zh * 0.05, size * 0.62, arrive, e - 0.1, plate=OK_GREEN, layer=6)
    out.append(_fill(PLATE, xb, cy - zh * 0.05, arrive, arrive + 0.6, WHITE, f"\\1a&HFF&\\3c{OK_GREEN}\\bord6{_scale(size)}\\t(0,560,{_scale(size * 1.6)})\\fad(0,560)", layer=6, an=5))
    out.append(_text("Updated", cx, cy + zh * 0.33, zh * 0.14, OK_GREEN, arrive + 0.1, e - 0.1, "\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)\\fad(60,0)"))
    return out


SINGLE = {"rec": ("rec", "REC", ("record", "recording", "replay")), "save": ("save", "SAVED", ("save", "saves", "saved")),
          "upload": ("upload", "UPLOADED", ("upload", "uploads")), "delete": ("delete", "DELETED", ("delete", "deleted"))}


def single(kind: str, s: float, e: float, w: int, h: int, words: list[dict], side: bool = False, layout: str = "", state: dict | None = None) -> list[str]:
    """One icon with a small animation (a blinking REC dot, a saved tick, an upload bounce, a trash shake), shown for about two and a half seconds."""
    name, label, keys = SINGLE[kind]
    cx, cy, zw, zh = zone(w, h, side, layout)
    state = state if state is not None else {}
    t = max(s + 0.2, min(_word_time(words, keys, s + 0.4), e - 1.0), state.get("after", 0.0))  # two icons in one part never sit on top of each other
    if t > e - 0.8:
        return []
    b = min(e - 0.05, t + 2.6)
    state["after"] = b + 0.1
    size = zh * 0.5
    ix = cx - size * 0.9
    out: list[str] = []
    plate = RED if kind == "rec" else GOLD
    if kind == "upload":
        tags = f"\\move({ix:.0f},{cy:.0f},{ix:.0f},{cy - size * 0.25:.0f},300,700)"
    elif kind == "delete":
        tags = "\\t(450,570,\\frz9)\\t(570,690,\\frz-9)\\t(690,810,\\frz6)\\t(810,930,\\frz0)"
    else:
        tags = ""
    out += icon(name, ix, cy, size, t, b, plate=plate, tags=tags)
    out.append(_fill(PLATE, ix, cy, t, t + 0.55, WHITE, f"\\1a&HFF&\\3c{plate}\\bord6{_scale(size)}\\t(0,520,{_scale(size * 1.55)})\\fad(0,520)", layer=6, an=5))
    if kind == "rec":
        out += _arrow_blink(ix + size * 0.75, cy - size * 0.05, size * 0.09, t, b)
        out.append(_text(label, ix + size * 0.95, cy, size * 0.5, WHITE, t + 0.1, b, "\\fad(80,200)", an=4))
    else:
        out.append(_text(label, ix + size * 0.65, cy, size * 0.5, WHITE, t + 0.45, b, "\\fscx70\\fscy70\\t(0,160,\\fscx100\\fscy100)\\fad(60,200)", an=4))
        if kind == "save":
            out += icon("check", ix + size * 0.42, cy + size * 0.38, size * 0.42, t + 0.4, b, plate=OK_GREEN, layer=6)
    return out


def paddle(s: float, e: float, w: int, h: int, words: list[dict], side: bool = False, layout: str = "") -> list[str]:
    """The gamepad icon with "back paddle = save", big, for the whole part (so people see WHICH button saves the replay)."""
    cx, cy, zw, zh = zone(w, h, side, layout)
    size = zh * 0.5
    x = cx - zw / 2 + size * 0.7
    out = icon("play", x, cy, size, s + 0.2, e - 0.1)
    out.append(_fill(PLATE, x, cy, s + 0.5, s + 1.1, WHITE, f"\\1a&HFF&\\3c{GOLD}\\bord7{_scale(size * 0.9)}\\t(0,560,{_scale(size * 1.7)})\\fad(0,560)", layer=6, an=5))
    out.append(_text("Back paddle", x + size * 0.7, cy - size * 0.2, size * 0.36, WHITE, s + 0.35, e - 0.1, "\\fad(120,0)", an=4))
    out.append(_text("= save the replay", x + size * 0.7, cy + size * 0.22, size * 0.3, GOLD, s + 0.5, e - 0.1, "\\fad(120,0)", an=4))
    return out


def replay(s: float, e: float, w: int, h: int, words: list[dict], side: bool = False, layout: str = "") -> list[str]:
    """For a clip that IS a saved instant replay: a flash, a big SAVED!, and a badge that says what this is, so nobody mistakes it for a normal recording."""
    cx, cy, zw, zh = zone(w, h, side, layout)
    d = e - s
    out = flash(s + 0.1, w, h)
    out.append(_text("Saved!", cx, cy - zh * 0.55, zh * 0.5, GOLD, s + 0.1, min(e - 0.1, s + 1.9), "\\fscx60\\fscy60\\t(0,140,\\fscx118\\fscy118)\\t(140,260,\\fscx100\\fscy100)\\fad(0,400)", layer=7))
    bw, bh = zw * 0.7, zh * 0.62
    out.append(_fill(rect(0, 0, bw, bh), cx - bw / 2, cy - bh / 2 + zh * 0.15, s + 0.2, e - 0.1, PANEL, "\\1a&H38&\\fad(200,200)", layer=2))
    out += _arrow_blink(cx - bw / 2 + zh * 0.12, cy + zh * 0.15 - bh * 0.22, zh * 0.05, s + 0.3, e - 0.1)
    out.append(_text("Instant replay", cx, cy + zh * 0.15 - bh * 0.2, zh * 0.2, WHITE, s + 0.3, e - 0.1, "\\fad(150,150)"))
    out.append(_text("Saved clip: the last 1 minute", cx, cy + zh * 0.15 + bh * 0.2, zh * 0.14, GOLD, s + 0.4, e - 0.1, "\\fad(150,150)"))
    return out


def events(name: str, s: float, e: float, size: tuple[int, int], words: list[dict], side: bool = False, layout: str = "", state: dict | None = None) -> list[str]:
    w, h = size
    if e - s < 1.2:
        return []
    if name == "dashcam":
        return dashcam(s, e, w, h, words, side, layout)
    if name == "paddle":
        return paddle(s, e, w, h, words, side, layout)
    if name == "replay":
        return replay(s, e, w, h, words, side, layout)
    if name == "flow":
        return flow(s, e, w, h, words, side, layout)
    if name == "pull":
        return pull(s, e, w, h, words, side, layout)
    if name in SINGLE:
        return single(name, s, e, w, h, words, side, layout, state)
    return []


STEP_ICONS = (("power off", "power"), ("power on", "power"), ("shut", "power"), ("start", "power"), ("boot", "power"), ("remote", "phone"), ("control", "phone"), ("dash", "rec"), ("replay", "rec"), ("record", "rec"),
              ("save", "save"), ("sync", "sync"), ("cloud", "sync"), ("upload", "upload"), ("post", "upload"), ("youtube", "upload"), ("delete", "delete"), ("code", "laptop"), ("update", "laptop"))


def step_icon(label: str) -> str:
    """The icon that stands for a step, from its label ("3. Dashcam" -> a record dot); "" when no word matches (the number is shown instead)."""
    low = str(label).lower()
    for word, name in STEP_ICONS:
        if word in low:
            return name
    return ""


def step_bar(parts: list[dict], size: tuple[int, int], total: int, steps: list[int | None], title_h: int, top_margin: int) -> list[str]:
    """The step progress bar at the top: one segment per step; the finished ones are gold and the current one fills up. Above each segment sits the step's icon
    (an emoji-style picture), which pops in only when the video gets to that step and stays."""
    w, h = size
    if total < 1 or not parts:
        return []
    vertical = h > w
    bw = w * (0.78 if vertical else 0.34)
    gap = max(8, w * 0.008)
    seg = (bw - gap * (total - 1)) / total
    bx = (w - bw) / 2
    bh = max(14, h * (0.011 if vertical else 0.016))
    out: list[str] = []
    cur = 0
    prev = 0
    first = True
    final = parts[-1]["end"]
    shown: set[int] = set()
    for i, p in enumerate(parts):
        if steps[i]:
            prev, cur = cur, steps[i]
        if not cur:
            continue
        s, e = p["start"], p["end"]
        changed = steps[i] is not None and steps[i] != prev
        by = top_margin + (title_h if (title_h and i == 0) else 0) + h * 0.045
        for k in range(1, total + 1):
            x = bx + (k - 1) * (seg + gap)
            if k < cur or (k == cur and not changed):
                out.append(_fill(rect(0, 0, seg, bh), x, by, s, e, GOLD, "\\fad(80,80)" if first else "", layer=1))
            else:
                out.append(_fill(rect(0, 0, seg, bh), x, by, s, e, GREY, "", layer=1))
            if k == cur and changed:
                out.append(_fill(rect(0, 0, seg, bh), x, by, s, e, GOLD, f"\\clip({x:.0f},{by:.0f},{x:.0f},{by + bh:.0f})\\t(120,620,\\clip({x:.0f},{by:.0f},{x + seg:.0f},{by + bh:.0f}))", layer=1))
        if steps[i] and steps[i] not in shown:  # the icon of this step appears now, not before
            shown.add(steps[i])
            bub = bh * 3.4
            xc = bx + (cur - 1) * (seg + gap) + seg / 2
            yc = by - bub * 0.75
            name = step_icon(p.get("label", ""))
            if name:
                out += icon(name, xc, yc, bub, s, final, plate=RED if name == "rec" else GOLD, layer=2)
            else:
                out += icon("blank", xc, yc, bub, s, final, layer=2)
                out.append(_line(5, s, final, f"{{\\an5\\pos({xc:.0f},{yc:.0f})\\fs{bub * 0.7:.0f}\\bord0\\shad0\\c{DARK}}}{cur}"))
        first = False
    return out
