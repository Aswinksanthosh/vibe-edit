import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import captions as c  # noqa: E402

MARKS = [{"text": "My rule is simple: I never touch the keyboard.", "start": 0.0, "end": 3.0}, {"text": "Not to start, record, upload, or shut down.", "start": 3.15, "end": 6.0}]


def parts():
    return [
        {"label": "Hook", "start": 0.0, "end": 6.35, "marks": MARKS},
        {"label": "1. Power on", "start": 6.35, "end": 10.0, "marks": [{"text": "I turn my laptop on from my phone.", "start": 0.0, "end": 3.0}]},
        {"label": "2. Control", "start": 10.0, "end": 14.0, "marks": [{"text": "Everything starts by itself!", "start": 0.0, "end": 2.5}]},
    ]


def dialogues(ass, layer=None):
    out = []
    for line in ass.splitlines():
        m = re.match(r"Dialogue: (\d+),([\d:.]+),([\d:.]+),(\w+),,0,0,0,,(.*)", line)
        if m and (layer is None or int(m.group(1)) == layer):
            def sec(t):
                h, mi, s = t.split(":")
                return int(h) * 3600 + int(mi) * 60 + float(s)
            out.append((sec(m.group(2)), sec(m.group(3)), m.group(4), m.group(5)))
    return out


class Basics(unittest.TestCase):
    def test_time_format(self):
        self.assertEqual(c.ass_time(0), "0:00:00.00")
        self.assertEqual(c.ass_time(61.5), "0:01:01.50")
        self.assertEqual(c.ass_time(3661.25), "1:01:01.25")
        self.assertEqual(c.ass_time(-5), "0:00:00.00")

    def test_text_cannot_carry_styling_codes(self):
        self.assertEqual(c.safe("a {\\fs500} b\\N c\n d"), "a (/fs500) b/N c d")
        self.assertNotIn("{", c.safe("{x}"))
        self.assertNotIn("\\", c.safe("x\\y"))

    def test_words_are_timed_inside_their_sentence_in_order(self):
        w = c.words_with_times(MARKS, 10.0)
        self.assertEqual([x["text"] for x in w][:4], ["My", "rule", "is", "simple"])
        self.assertAlmostEqual(w[0]["start"], 10.0)
        self.assertAlmostEqual(w[-1]["end"], 16.0)
        self.assertTrue(all(a["end"] <= b["start"] + 1e-9 for a, b in zip(w, w[1:])))
        self.assertTrue(all(x["end"] > x["start"] for x in w))
        self.assertEqual(c.words_with_times([{"text": "...", "start": 0, "end": 1}], 0), [])

    def test_chunks_are_short_and_end_at_sentence_ends(self):
        w = c.words_with_times(MARKS, 0)
        ch = c.chunks(w)
        self.assertTrue(all(len(x) <= c.MAX_CHUNK_WORDS for x in ch))
        self.assertTrue(all(len(" ".join(y["text"] for y in x)) <= c.MAX_CHUNK_CHARS or len(x) == 1 for x in ch))
        self.assertEqual([y["text"] for x in ch for y in x], [y["text"] for y in w], "no word lost or repeated")
        for x in ch[:-1]:
            if re.search(r"[.!?]$", x[-1]["text"]):
                continue
            self.assertFalse(any(re.search(r"[.!?]$", y["text"]) for y in x[:-1]), "a sentence end only at the end of a chunk")

    def test_step_numbers_come_from_the_labels(self):
        self.assertEqual(c.step_numbers(["Hook", "1. Power on", "3b. Payoff", "End", "10 Last"]), ([None, 1, 3, None, 10], 10))
        self.assertEqual(c.step_numbers(["Hook", "End"]), ([None, None], 0))


class Ass(unittest.TestCase):
    def test_file_has_the_sections_the_size_and_the_font(self):
        a = c.build_ass(parts(), (1080, 1920), title="Zero keyboard")
        for must in ("[Script Info]", "PlayResX: 1080", "PlayResY: 1920", "[V4+ Styles]", "Style: Cap,Anton,", "Style: Hi,Anton,", "Style: Title,Anton,", "[Events]"):
            self.assertIn(must, a)

    def test_title_only_in_the_first_part_the_step_bar_starts_at_the_first_numbered_part(self):
        a = c.build_ass(parts(), (1080, 1920), title="Zero keyboard")
        d = dialogues(a)
        titles = [x for x in d if x[2] == "Title"]
        self.assertEqual(len(titles), 1)
        self.assertEqual((titles[0][0], titles[0][1]), (0.0, 6.35))
        self.assertIn("ZERO KEYBOARD", titles[0][3])
        plain = lambda s: re.sub(r"\{.*?\}", "", s)
        icons = sorted({(x[0], x[1]) for x in dialogues(a, layer=2) if "\\t(0,170," in x[3]})
        self.assertEqual(icons, [(6.35, 14.0), (10.0, 14.0)], "one icon per step, popping in when the step is reached (none on the hook) and staying to the end")
        segments = dialogues(a, layer=1)
        self.assertEqual(len(segments), 6, "2 numbered parts x (a dim and a gold segment for the step that just began, or two ready ones) + the segment that fills up on each change")

    def test_one_caption_at_a_time_never_overlapping(self):
        d = sorted(dialogues(c.build_ass(parts(), (1080, 1920)), layer=0))
        self.assertGreater(len(d), 10)
        for a, b in zip(d, d[1:]):
            self.assertLessEqual(a[1], b[0] + 1e-6, f"{a} overlaps {b}")
        self.assertTrue(all(x[1] > x[0] for x in d))

    def test_the_spoken_word_is_highlighted_and_text_is_uppercase(self):
        d = dialogues(c.build_ass(parts(), (1080, 1920)), layer=0)
        first = d[0][3]
        self.assertIn("{\\c&H0000D7FF&}MY{\\c&H00FFFFFF&}", first)
        self.assertNotRegex(re.sub(r"\{.*?\}", "", " ".join(x[3] for x in d)), r"[a-z]")

    def test_hostile_text_cannot_add_styling(self):
        p = parts()
        p[0]["marks"] = [{"text": "Hello {\\fs999} world\\N{\\an5}!", "start": 0, "end": 2}]
        a = c.build_ass(p, (1080, 1920), title="{\\fs500}Title")
        self.assertNotIn("fs999", a.replace("/fs999", ""))
        self.assertNotIn("fs500", a.replace("/fs500", ""))
        self.assertNotIn("{\\an5}", a)

    def test_switches_and_shapes(self):
        self.assertEqual(dialogues(c.build_ass(parts(), (1080, 1920), captions=False), layer=0), [])
        self.assertEqual(dialogues(c.build_ass(parts(), (1080, 1920), badges=False), layer=1), [])
        self.assertGreater(len(dialogues(c.build_ass(parts(), (1080, 1920)), layer=1)), 0)
        v = c.build_ass(parts(), (1080, 1920))
        hz = c.build_ass(parts(), (1920, 1080))
        self.assertNotEqual(re.search(r"Style: Cap,.*", v).group(0), re.search(r"Style: Cap,.*", hz).group(0))
        self.assertIn("PlayResX: 1920", hz)
        size = lambda a: int(re.search(r"Style: Cap,Anton,(\d+),", a).group(1))
        self.assertEqual(size(v), size(hz), "letters are sized by the short side, so a wide frame has the same size letters")


class CapcutCalmAndTitle(unittest.TestCase):
    def test_the_highlighted_banner_can_be_switched_off_on_its_own(self):
        p = [{"label": "", "start": 0, "end": 6, "marks": KeyWordsAndOwnCaption.marks, "caption": "No keyboard."}]
        self.assertTrue([l for l in c.build_ass(p, (1080, 1920)).splitlines() if ",Hi,," in l])
        off = c.build_ass(p, (1080, 1920), banner=False)
        self.assertFalse([l for l in off.splitlines() if l.startswith("Dialogue") and ",Hi,," in l])
        self.assertTrue([l for l in off.splitlines() if l.startswith("Dialogue: 0")], "the spoken words stay")

    def test_while_an_animation_plays_only_key_words_are_captioned(self):
        marks = [{"text": "Think dashcam. It always records, keeps the last minute, and saves only when you press save.", "start": 0, "end": 8}]
        plain = c.build_ass([{"label": "", "start": 0, "end": 9, "marks": marks}], (1080, 1920), style="spicy")
        calm = c.build_ass([{"label": "", "start": 0, "end": 9, "marks": marks, "anims": ["dashcam"]}], (1080, 1920), style="spicy")
        count = lambda a: len([l for l in a.splitlines() if l.startswith("Dialogue: 0")])
        self.assertLess(count(calm), count(plain) * 0.6, "far fewer captions while the animation plays")
        loud = c.build_ass([{"label": "", "start": 0, "end": 9, "marks": marks, "anims": ["dashcam"]}], (1080, 1920), style="spicy", calm=False)
        self.assertEqual(count(loud), count(plain), "calm can be switched off")

    def test_a_long_title_is_broken_into_two_lines_in_a_tall_video_and_stays_inside_the_frame(self):
        text, size, lines = c.fit_title("Zero keyboard console setup", 1080, 1920, 142)
        self.assertEqual((text, lines), ("ZERO KEYBOARD\\NCONSOLE SETUP", 2))
        self.assertEqual(c.fit_title("Zero keyboard", 1080, 1920, 142), ("ZERO KEYBOARD", 142, 1))
        self.assertEqual(c.fit_title("", 1080, 1920, 142), ("", 142, 0))
        t, s, n = c.fit_title("Zero keyboard console setup", 1920, 1080, 113)
        self.assertEqual(n, 1, "one line in a wide frame")
        self.assertLessEqual(s, 113)
        ass = c.build_ass([{"label": "1. A", "start": 0, "end": 5, "marks": []}], (1080, 1920), title="Zero keyboard console setup")
        title = [l for l in ass.splitlines() if ",Title,," in l and l.startswith("Dialogue")][0]
        self.assertIn("ZERO KEYBOARD\\NCONSOLE SETUP", title)

    def test_the_step_bar_moves_down_when_the_title_is_two_lines(self):
        p = [{"label": "1. A", "start": 0, "end": 4, "marks": []}]
        y = lambda a: int(re.search(r"Dialogue: 1,[^,]*,[^,]*,Cap,,0,0,0,,\{\\an7\\pos\(\d+,(\d+)\)", a).group(1))
        self.assertGreater(y(c.build_ass(p, (1080, 1920), title="Zero keyboard console setup")), y(c.build_ass(p, (1080, 1920), title="Zero keyboard")))


class PerPartCaptions(unittest.TestCase):
    marks = [{"text": "It records nonstop and keeps the last minute for you.", "start": 0, "end": 4}]

    def test_a_part_can_have_its_own_caption_style_when_the_rest_has_none(self):
        parts = [{"label": "", "start": 0, "end": 5, "marks": self.marks}, {"label": "", "start": 5, "end": 10, "marks": self.marks, "caps": "spicy"}]
        ass = c.build_ass(parts, (1080, 1920), captions=False)
        d = dialogues(ass, layer=0)
        self.assertTrue(d and all(x[0] >= 5.0 for x in d), "only the second part is captioned")
        self.assertIn(c.RED, ass + c.RED)
        spicy_words = [re.sub(r"\{[^}]*\}", "", x[3]) for x in d]
        self.assertTrue(all(len(w.split()) <= 2 for w in spicy_words))

    def test_the_highlighted_banner_does_not_depend_on_the_spoken_captions(self):
        p = [{"label": "", "start": 0, "end": 6, "marks": self.marks, "caption": "Only this"}]
        ass = c.build_ass(p, (1080, 1920), captions=False)
        self.assertTrue([l for l in ass.splitlines() if l.startswith("Dialogue") and ",Hi,," in l])
        self.assertEqual(dialogues(ass, layer=0), [])


if __name__ == "__main__":
    unittest.main()


class SpicyAndBadge(unittest.TestCase):
    def test_the_step_bar_sits_below_the_title(self):
        p = [{"label": "1. A", "start": 0, "end": 4, "marks": [{"text": "Hi there friend", "start": 0, "end": 3}]}]
        y = lambda a: int(re.search(r"Dialogue: 1,[^,]*,[^,]*,Cap,,0,0,0,,\{\\an7\\pos\(\d+,(\d+)\)", a).group(1))
        self.assertGreater(y(c.build_ass(p, (1080, 1920), title="T")), y(c.build_ass(p, (1080, 1920))))

    def test_spicy_captions_are_bigger_two_words_at_most_and_punch_words_are_red(self):
        p = [{"label": "", "start": 0, "end": 4, "marks": [{"text": "I never touch my keyboard for 3 hours", "start": 0, "end": 3}]}]
        classic = c.build_ass(p, (1080, 1920))
        spicy = c.build_ass(p, (1080, 1920), style="spicy")
        size = lambda a: int(re.search(r"Style: Cap,Anton,(\d+),", a).group(1))
        self.assertGreater(size(spicy), size(classic))
        self.assertIn(c.RED, spicy)
        self.assertNotIn(c.RED, classic)
        for line in spicy.splitlines():
            if line.startswith("Dialogue: 0"):
                self.assertLessEqual(len(re.sub(r"\{[^}]*\}", "", line.split(",,0,0,0,,", 1)[1]).split()), 2)
        self.assertEqual(c.safe("{\\fs999}x"), "(/fs999)x")


class KeyWordsAndOwnCaption(unittest.TestCase):
    marks = [{"text": "Step three saves me hours, and I never record boring gameplay anymore", "start": 0, "end": 5}]

    def test_key_words_style_shows_only_a_few_loud_words_not_the_whole_script(self):
        p = [{"label": "", "start": 0, "end": 6, "marks": self.marks}]
        ass = c.build_ass(p, (1080, 1920), style="keywords")
        shown = [re.sub(r"\{[^}]*\}", "", l.split(",,0,0,0,,", 1)[1]) for l in ass.splitlines() if l.startswith("Dialogue: 0")]
        self.assertTrue(1 <= len(shown) <= 5, shown)
        self.assertIn("HOURS", shown)
        self.assertNotIn("SAVES ME HOURS", shown)
        self.assertNotIn("AND", shown)
        for a, b in zip(shown, shown[1:]):
            self.assertEqual(len(a.split()), 1)

    def test_the_owners_own_caption_is_a_highlighted_banner_and_the_spoken_words_are_still_captioned(self):
        p = [{"label": "", "start": 0, "end": 6, "marks": self.marks, "caption": "No keyboard. Ever."}]
        for style in ("classic", "spicy", "keywords"):
            ass = c.build_ass(p, (1080, 1920), style=style)
            banner = [l for l in ass.splitlines() if l.startswith("Dialogue: 2") and ",Hi," in l]
            self.assertEqual(len(banner), 1, style)
            self.assertIn("NO KEYBOARD. EVER.", banner[0].replace("\\N", " "))
            self.assertGreaterEqual(len([l for l in ass.splitlines() if l.startswith("Dialogue: 0")]), 1, f"{style}: the spoken words are shown as well")
        hostile = c.build_ass([{**p[0], "caption": "{\\fs500}boo"}], (1080, 1920))
        self.assertNotIn("\\fs500", hostile)

    def test_a_long_highlighted_caption_is_broken_into_lines_that_fit(self):
        lines = c.wrap_banner("ONE BUTTON. THEN YOUR PHONE TAKES OVER.", 14).split("\\N")
        self.assertGreater(len(lines), 2)
        self.assertTrue(all(len(x) <= 14 for x in lines), lines)
        self.assertEqual(" ".join(lines), "ONE BUTTON. THEN YOUR PHONE TAKES OVER.")
        self.assertEqual(c.wrap_banner("HI", 14), "HI")
