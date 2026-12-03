import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import anims  # noqa: E402
import captions as c  # noqa: E402

W, H = 1080, 1920


def words(*items):
    """[(text, start)] -> the word list the animations are cued from"""
    return [{"text": t, "start": s, "end": s + 0.3} for t, s in items]


def times(lines):
    out = []
    for line in lines:
        m = re.match(r"Dialogue: (\d+),([\d:.]+),([\d:.]+),", line)
        h, mi, s = m.group(2).split(":")
        a = int(h) * 3600 + int(mi) * 60 + float(s)
        h, mi, s = m.group(3).split(":")
        out.append((a, int(h) * 3600 + int(mi) * 60 + float(s)))
    return out


def text_of(lines):
    return " ".join(re.sub(r"\{[^}]*\}", "", l.split(",,0,0,0,,", 1)[1]) for l in lines)


class Animations(unittest.TestCase):
    def test_every_animation_stays_inside_its_part_and_draws_something(self):
        for name in anims.NAMES:
            ev = anims.events(name, 10.0, 22.0, (W, H), words(("record", 11.0), ("save", 14.0)))
            self.assertGreater(len(ev), 3, name)
            for a, b in times(ev):
                self.assertGreaterEqual(a, 10.0 - 1e-6, name)
                self.assertLessEqual(b, 22.0 + 1e-6, f"{name} runs past the end of its part")
                self.assertGreater(b, a, name)

    def test_unknown_names_and_tiny_parts_draw_nothing(self):
        self.assertEqual(anims.events("wobble", 0, 10, (W, H), []), [])
        self.assertEqual(anims.events("dashcam", 0, 1.0, (W, H), []), [])

    def test_the_dashcam_press_follows_the_word_save_and_says_it_is_an_nvidia_feature(self):
        ev = anims.events("dashcam", 0.0, 20.0, (W, H), words(("only", 3.0), ("save", 8.0)))
        self.assertIn("NEEDS NVIDIA", text_of(ev))
        self.assertIn("1 MINUTE", text_of(ev))
        win = [l for l in ev if "\\clip(" in l and ",Cap," in l and "\\t(0,420" in l]
        self.assertEqual(len(win), 1)
        self.assertAlmostEqual(times(win)[0][0], 8.0, delta=0.01, msg="the last minute lights up when the voice says save")
        early = anims.events("dashcam", 0.0, 20.0, (W, H), [])
        self.assertAlmostEqual(times([l for l in early if "\\t(0,420" in l and "\\clip(" in l])[0][0], 10.0, delta=0.01, msg="without the word it is halfway")

    def test_the_flow_icons_pop_in_on_their_words_in_order(self):
        ev = anims.events("flow", 0.0, 12.0, (W, H), words(("play", 2.0), ("record", 4.0), ("save", 6.0), ("upload", 8.0), ("delete", 10.0)))
        starts = sorted({round(times([l])[0][0], 2) for l in ev if "\\t(0,170" in l and "\\1c" + anims.GOLD in l or "\\t(0,170" in l and "\\1c" + anims.RED in l})
        self.assertEqual(starts, [2.0, 4.0, 6.0, 8.0, 10.0])
        self.assertEqual(text_of(ev).count("PLAY"), 1)
        for label in ("RECORD", "SAVE", "UPLOAD", "DELETE"):
            self.assertIn(label, text_of(ev))

    def test_a_move_replaces_the_position_so_things_really_travel(self):
        for line in anims.events("pull", 0.0, 10.0, (W, H), []) + anims.events("dashcam", 0.0, 20.0, (W, H), []):
            self.assertFalse("\\move(" in line and "\\pos(" in line, line)

    def test_wide_and_tall_videos_use_different_zones_and_the_side_panel_narrows_it(self):
        _, cy_v, _, zh_v = anims.zone(1080, 1920)
        _, cy_h, _, zh_h = anims.zone(1920, 1080)
        self.assertGreater(cy_v - zh_v / 2, 1920 * 0.70, "in a tall video it sits under the captions")
        self.assertGreater(cy_h - zh_h / 2, 1080 * 0.31, "in a wide video it sits under the highlighted caption")
        self.assertLess(cy_h + zh_h / 2, 1080 * 0.72, "and above the captions")
        self.assertGreaterEqual(zh_h, 1080 * 0.25, "big enough to read")
        self.assertLess(anims.zone(1920, 1080, side=True)[2], anims.zone(1920, 1080)[2])

    def test_the_capcut_layout_moves_the_animations_up_so_the_bottom_is_free_for_captions(self):
        for size in ((1080, 1920), (1920, 1080)):
            _, cy, _, zh = anims.zone(*size, layout="capcut")
            self.assertLess(cy + zh / 2, size[1] * 0.5, "above the middle of the frame")
        ev = anims.events("dashcam", 0.0, 20.0, (W, H), [], layout="capcut")
        ys = [int(m.group(1)) for l in ev for m in [re.search(r"\\pos\(\d+,(\d+)\)", l)] if m]
        self.assertTrue(ys and max(ys) < H * 0.5, "nothing is drawn in the lower half")

    def test_two_small_icons_in_one_part_take_turns(self):
        st: dict = {}
        w = words(("upload", 12.0), ("delete", 12.8))
        first = times(anims.events("upload", 10.0, 22.0, (W, H), w, state=st))
        second = times(anims.events("delete", 10.0, 22.0, (W, H), w, state=st))
        self.assertLessEqual(max(b for _, b in first), min(a for a, _ in second) + 1e-6, "the delete icon waits for the upload icon to finish")
        self.assertEqual(anims.events("delete", 10.0, 12.0, (W, H), [], state={"after": 11.9}), [], "no room left in a short part: nothing is drawn")

    def test_the_build_asks_the_parts_for_their_animations(self):
        parts = [{"label": "1. A", "start": 0, "end": 8, "marks": [{"text": "Save it now.", "start": 0, "end": 3}], "anims": ["save"]}, {"label": "2. B", "start": 8, "end": 12, "marks": []}]
        ass = c.build_ass(parts, (W, H))
        self.assertIn("SAVED", ass)
        self.assertNotIn("SAVED", c.build_ass([{**parts[0], "anims": []}, parts[1]], (W, H)))

    def test_text_in_the_animations_cannot_carry_styling_codes(self):
        self.assertEqual(text_of([l for l in anims.events("rec", 0, 8, (W, H), []) if "REC" in l]).strip(), "REC")


class StepBar(unittest.TestCase):
    def parts(self):
        return [{"label": "Hook", "start": 0, "end": 4, "marks": []}, {"label": "1. A", "start": 4, "end": 8, "marks": []}, {"label": "2. B", "start": 8, "end": 12, "marks": []}, {"label": "Extra", "start": 12, "end": 15, "marks": []}, {"label": "3. C", "start": 15, "end": 20, "marks": []}]

    def test_the_bar_starts_at_the_first_step_and_stays_through_unnumbered_parts(self):
        ass = c.build_ass(self.parts(), (W, H))
        seg = [l for l in ass.splitlines() if l.startswith("Dialogue: 1,")]
        spans = sorted({times([l])[0] for l in seg})
        self.assertEqual(spans[0][0], 4.0, "nothing before the first step")
        self.assertEqual(spans[-1][1], 20.0)
        self.assertIn((12.0, 15.0), spans, "the bar stays on the unnumbered part, at the last step")

    def test_each_step_gets_its_icon_only_when_it_is_reached_and_it_stays(self):
        ass = c.build_ass(self.parts(), (W, H))
        pops = sorted({times([l])[0] for l in ass.splitlines() if l.startswith("Dialogue: 2,") and "\\t(0,170," in l})
        self.assertEqual(pops, [(4.0, 20.0), (8.0, 20.0), (15.0, 20.0)], "icons for step 1, 2 and 3: nothing on the hook or on the part between")
        fills = [l for l in ass.splitlines() if l.startswith("Dialogue: 1,") and "\\t(120,620,\\clip(" in l]
        self.assertEqual(len(fills), 3, "one filling segment per step")

    def test_a_step_icon_comes_from_the_words_of_its_label(self):
        self.assertEqual([anims.step_icon(x) for x in ("1. Start", "2. Remote control", "3. Dashcam", "4. Sync", "5. Post it", "6. Power off", "7. Zzz")], ["power", "phone", "rec", "sync", "upload", "power", ""])

    def test_the_highlighted_minute_stays_to_the_end_of_the_part(self):
        ev = anims.events("dashcam", 0.0, 20.0, (W, H), words(("save", 8.0)))
        win = [l for l in ev if "\\t(0,420" in l and "\\clip(" in l]
        self.assertEqual(times(win)[0][1], 19.9, "no flying away: it stays")
        self.assertTrue(any("1 MINUTE" in l and times([l])[0][1] == 19.9 for l in ev), "and the label above it stays too")


if __name__ == "__main__":
    unittest.main()
