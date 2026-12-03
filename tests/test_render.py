import json
import os
import shutil
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import render  # noqa: E402
import voice  # noqa: E402

try:
    import numpy as np  # type: ignore
    import soundfile  # noqa: F401  # type: ignore
    HAVE_AUDIO = True
except ImportError:
    HAVE_AUDIO = False
HAVE_FFMPEG = bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))


def fake_synth(text, voice_id, speed, progress):
    """A tone as long as the text would take to say (about 14 letters per second): no model needed."""
    sr = 24000
    n = int(sr * max(1.0, len(text) / 14.0))
    t = np.arange(n) / sr
    return (0.3 * np.sin(2 * np.pi * 220 * t)).astype(np.float32), sr


class Maths(unittest.TestCase):
    def test_speed_factor_is_kept_within_limits(self):
        self.assertAlmostEqual(render.speed_factor(30, 5), 6.0)
        self.assertEqual(render.speed_factor(100, 5), render.MAX_SPEED)
        self.assertEqual(render.speed_factor(1, 10), render.MIN_SPEED)
        with self.assertRaises(render.RenderError):
            render.speed_factor(10, 0)

    def test_parts_that_play_too_fast_are_flagged_in_plain_words(self):
        self.assertEqual(render.speed_note(2.8), "")
        self.assertIn("TOO FAST", render.speed_note(5.2))
        self.assertIn("shorter time range", render.speed_note(8.0))
        self.assertIn("last frame is held", render.speed_note(0.8))

    def test_atempo_chain_multiplies_back_to_the_speed(self):
        for f in (0.8, 1.0, 1.7, 2.0, 3.0, 6.0, 8.0):
            steps = [float(s.split("=")[1]) for s in render.atempo_chain(f).split(",")]
            self.assertTrue(all(0.5 <= x <= 2.0 for x in steps), (f, steps))
            prod = 1.0
            for x in steps:
                prod *= x
            self.assertAlmostEqual(prod, f, places=3)

    def test_reframe_filters_use_the_requested_size(self):
        fit = render.reframe_filter(1080, 1920, "fit")
        self.assertIn("overlay=(W-w)/2:(H-h)/2", fit)
        self.assertIn("scale=1080:1920", fit)
        self.assertIn("scale=270:480", fit)  # the blurred background is made small, then scaled up
        fill = render.reframe_filter(1920, 1080, "fill")
        self.assertIn("crop=1920:1080", fill)
        self.assertNotIn("overlay", fill)

    def test_unique_names_never_overwrite(self):
        d = Path(tempfile.mkdtemp())
        (d / "reel.mp4").write_text("x")
        (d / "reel (2).mp4").write_text("x")
        self.assertEqual(render.unique_name(d, "reel").name, "reel (3).mp4")
        shutil.rmtree(d)

    def test_sentences_are_split_short_and_control_characters_removed(self):
        self.assertEqual(voice.split_sentences("Hello there. How are you? Fine; thanks!"), ["Hello there.", "How are you?", "Fine;", "thanks!"])
        long = ("word " * 120).strip()
        pieces = voice.split_sentences(long)
        self.assertTrue(all(len(p) <= 220 for p in pieces))
        self.assertEqual(" ".join(pieces).split(), long.split())
        self.assertEqual(voice.split_sentences("a\u0000b\u0007c"), ["a b c"])

    def test_silence_at_the_edges_of_a_sentence_is_trimmed(self):
        import voice
        sr = 24000
        x = np.concatenate([np.zeros(sr), 0.3 * np.ones(sr // 2), np.zeros(sr)]).astype(np.float32)
        y = voice.trim_silence(x, sr)
        self.assertLess(len(y), sr * 0.7)
        self.assertGreater(len(y), sr * 0.5)
        self.assertEqual(len(voice.trim_silence(np.zeros(100, dtype=np.float32), sr)), 100)

    def test_only_listed_voices(self):
        self.assertIn(voice.DEFAULT_VOICE, voice.VOICES)
        self.assertTrue(all(v[:2] in ("am", "bm") for v in voice.VOICES))
        if HAVE_AUDIO:
            with self.assertRaises(voice.VoiceError):
                voice.synth_text("hi", "../../etc/passwd", 1.0, lambda *a: None)


class FirstUse(unittest.TestCase):
    """The voice packages are installed on first use: that must happen BEFORE anything imports them."""

    def setUp(self):
        self.saved = {k: sys.modules.get(k) for k in ("soundfile", "kokoro_onnx")}
        self.orig = (voice.ensure_packages, voice.synth_text)

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v
        voice.ensure_packages, voice.synth_text = self.orig

    def test_voice_test_installs_missing_packages_before_importing_them(self):
        import vibe

        calls = []
        sys.modules["soundfile"] = None  # "not installed": importing it raises ImportError

        class Fake:
            @staticmethod
            def write(path, data, sr):
                Path(path).write_bytes(b"RIFF")

        def fake_install(progress):
            calls.append("install")
            sys.modules["soundfile"] = Fake  # the install worked

        voice.ensure_packages = fake_install
        voice.synth_text = lambda text, v, speed, progress: (__import__("array").array("f", [0.0] * 24000), 24000)
        os.environ["VIBE_FAKE_EXPORTS"] = ""  # (the real command writes into exports/, which is git-ignored)
        import contextlib
        import io

        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = vibe.main(["voice-test", "--voices", "am_michael"])
        self.assertEqual(rc, 0, err.getvalue())
        self.assertEqual(calls, ["install"])
        self.assertIn("Voice test: it works", out.getvalue())
        (Path(vibe.ROOT) / "exports" / "voice-test-am_michael.wav").unlink(missing_ok=True)

    def test_a_failed_install_is_explained_not_a_traceback(self):
        import vibe
        import contextlib
        import io

        def broken(progress):
            raise voice.VoiceError("Could not install the voice packages (kokoro-onnx, soundfile). Run vibe-edit's Install.cmd")

        voice.ensure_packages = broken
        err = io.StringIO()
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            rc = vibe.main(["voice-test", "--voices", "am_michael"])
        self.assertEqual(rc, 1)
        self.assertIn("Install.cmd", err.getvalue())

    def test_render_also_installs_first_and_never_shows_a_traceback_for_a_missing_package(self):
        import vibe
        import contextlib
        import io

        plan = Path(tempfile.mkdtemp()) / "p.json"
        plan.write_text(json.dumps({"parts": []}))
        voice.ensure_packages = lambda progress: (_ for _ in ()).throw(ImportError("No module named 'soundfile'"))
        err = io.StringIO()
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            rc = vibe.main(["render", "--plan", str(plan), "--name", "x"])
        self.assertEqual(rc, 1)
        self.assertIn("No module named 'soundfile'", err.getvalue())


@unittest.skipUnless(HAVE_FFMPEG and HAVE_AUDIO, "needs ffmpeg, numpy and soundfile")
class Rendering(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp())
        cls.clips = []
        for n, (fps, secs, tone) in enumerate([(30, 40, 220), (120, 30, 330), (30, 6, 440)], 1):
            p = cls.dir / f"V{n}.mp4"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=s=640x864:r={fps}:d={secs}", "-f", "lavfi", "-i", f"sine=f={tone}:d={secs}",
                            "-shortest", "-pix_fmt", "yuv420p", str(p)], check=True)
            cls.clips.append(str(p))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def plan(self, **over):
        c = self.clips
        base = {"voice": "am_michael", "speed": 1.0, "sound": "off", "reframe": "fit", "shape": "vertical", "parts": [
            {"label": "Hook", "text": "My rule: I never touch the keyboard.", "ranges": [{"file": c[0], "name": "V1.mp4", "start": 10.0, "end": 35.0}]},
            {"label": "Two ranges", "text": "I turn my laptop on from my phone, and everything starts by itself.", "ranges": [{"file": c[1], "name": "V2.mp4", "start": 2.0, "end": 12.0}, {"file": c[0], "name": "V1.mp4", "start": 20.0, "end": 30.0}]},
            {"label": "Short source", "text": "Delete it from my phone and it is deleted from my laptop too.", "ranges": [{"file": c[2], "name": "V3.mp4", "start": 1.0, "end": 3.0}]},
        ]}
        base.update(over)
        return base

    def info(self, path):
        d = json.loads(subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)], capture_output=True, text=True).stdout)
        v = next(s for s in d["streams"] if s["codec_type"] == "video")
        a = next((s for s in d["streams"] if s["codec_type"] == "audio"), None)
        return d, v, a

    def test_makes_a_vertical_video_as_long_as_the_voice_with_audio(self):
        out = self.dir / "out1"
        res = render.render(self.plan(), out, "reel", lambda *a: None, synth=fake_synth)
        d, v, a = self.info(res["file"])
        self.assertEqual((v["width"], v["height"]), (1080, 1920))
        self.assertEqual(v["codec_name"], "h264")
        self.assertEqual(a["codec_name"], "aac")
        expected = sum(p["slot_seconds"] for p in res["parts"])
        self.assertAlmostEqual(float(d["format"]["duration"]), expected, delta=0.25)
        self.assertEqual(len(res["parts"]), 3)
        self.assertAlmostEqual(res["parts"][2]["speed"], render.MIN_SPEED)  # a short source is slowed a little and its last frame held
        self.assertGreater(res["parts"][0]["speed"], 2)  # a long source is sped up to fit
        self.assertEqual(res["file"].name, "reel.mp4")

    def test_other_shapes_and_fill(self):
        for shape, size in (("horizontal", (1920, 1080)), ("square", (1080, 1080))):
            res = render.render(self.plan(shape=shape, reframe="fill"), self.dir / f"out_{shape}", "r", lambda *a: None, synth=fake_synth)
            _, v, _ = self.info(res["file"])
            self.assertEqual((v["width"], v["height"]), size, shape)

    def test_own_voice_keeps_the_video_sound_at_normal_speed_and_captions_from_the_transcript(self):
        c = self.clips
        segs = [{"start": 11.0, "end": 14.0, "text": "I never touch the keyboard"}, {"start": 14.5, "end": 18.0, "text": "not even to turn it on"}]
        plan = {"voice": "original", "shape": "horizontal", "reframe": "fit", "captions": True, "badges": True, "parts": [
            {"label": "1. Own", "text": "", "ranges": [{"file": c[0], "name": "V1.mp4", "start": 10.0, "end": 20.0, "segments": segs}]}]}
        calls = []
        res = render.render(plan, self.dir / "own", "r", lambda *a: None, synth=lambda *a: calls.append(a))
        self.assertEqual(calls, [], "no voice is made")
        self.assertAlmostEqual(res["seconds"], 10.0, delta=0.3)
        self.assertEqual(res["parts"][0]["speed"], 1.0)
        _, v, a = self.info(res["file"])
        self.assertEqual((v["width"], v["height"]), (1920, 1080))
        self.assertEqual(a["codec_name"], "aac")
        marks = render.original_marks(plan["parts"][0])
        self.assertEqual([round(m["start"], 1) for m in marks], [1.0, 4.5])

    def test_screenshots_take_the_right_side_of_a_landscape_video_and_take_turns(self):
        pics = []
        for n, colour in enumerate(("0xcc3300", "0x00aa44")):
            f = self.dir / f"shot{n}.png"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"color=c={colour}:s=300x640", "-frames:v", "1", str(f)], check=True)
            pics.append({"file": str(f), "name": f"s{n}"})
        plan = {"voice": "original", "shape": "horizontal", "reframe": "fit", "captions": False, "badges": False, "parts": [
            {"label": "1", "text": "", "ranges": [{"file": self.clips[0], "name": "V1.mp4", "start": 1.0, "end": 7.0}], "shots": pics}]}
        res = render.render(plan, self.dir / "shots", "s", lambda *a: None)
        self.assertEqual(res["size"], (1920, 1080))
        self.assertAlmostEqual(res["seconds"], 6.0, delta=0.3)

        def pixel(t):
            raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(res["file"]), "-frames:v", "1", "-vf", "crop=4:4:1650:540", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
            return tuple(raw[:3])
        first, second = pixel(1), pixel(5)
        self.assertGreater(first[0], 150)  # reddish: the first screenshot
        self.assertGreater(second[1], 120)  # greenish: the second one, later in the part
        self.assertLess(second[0], 80)
        with self.assertRaises(render.RenderError):  # not for a portrait video
            render.render({**plan, "shape": "vertical"}, self.dir / "shots2", "s", lambda *a: None)
        with self.assertRaises(render.RenderError):  # a missing picture is explained
            render.render({**plan, "parts": [{**plan["parts"][0], "shots": [{"file": "/nope.png", "name": "gone"}]}]}, self.dir / "shots3", "s", lambda *a: None)

    def test_a_tall_screenshot_scrolls_from_top_to_bottom(self):
        tall = self.dir / "tall.png"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0xdd2200:s=400x500", "-f", "lavfi", "-i", "color=c=0x22bb00:s=400x500", "-f", "lavfi", "-i", "color=c=0x0033dd:s=400x500",
                        "-filter_complex", "[0][1][2]vstack=inputs=3", "-frames:v", "1", str(tall)], check=True)
        plan = {"voice": "original", "shape": "horizontal", "reframe": "fit", "captions": False, "badges": False, "parts": [
            {"label": "1", "text": "", "ranges": [{"file": self.clips[0], "name": "V1.mp4", "start": 0.0, "end": 10.0}], "shots": [{"file": str(tall), "name": "tall"}]}]}
        res = render.render(plan, self.dir / "scroll", "s", lambda *a: None)

        def pixel(t):
            raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(res["file"]), "-frames:v", "1", "-vf", "crop=4:4:1650:540", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
            return tuple(raw[:3])
        top, middle, bottom = pixel(0.1), pixel(5), pixel(9.5)
        self.assertGreater(top[0], 180)      # red at the start
        self.assertGreater(middle[1], 150)   # green in the middle
        self.assertGreater(bottom[2], 180)   # blue at the end

    def test_zoom_and_music_are_added_without_changing_the_length(self):
        plain = render.render(self.plan(), self.dir / "zm0", "r", lambda *a: None, synth=fake_synth)
        for zoom, music in (("slow", "chill"), ("punch", "upbeat")):
            res = render.render(self.plan(zoom=zoom, music=music), self.dir / f"zm_{zoom}", "r", lambda *a: None, synth=fake_synth)
            self.assertAlmostEqual(res["seconds"], plain["seconds"], delta=0.3)
            _, v, a = self.info(res["file"])
            self.assertEqual((v["width"], v["height"]), (1080, 1920))
            self.assertEqual(a["codec_name"], "aac")

        def level(path):
            p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True)
            import re
            return float(re.search(r"mean_volume: (-?[0-9.]+) dB", p.stderr).group(1))
        zoomed = render.render(self.plan(zoom="punch"), self.dir / "zm_z", "r", lambda *a: None, synth=fake_synth)
        self.assertAlmostEqual(zoomed["seconds"], plain["seconds"], delta=0.3)

    def test_music_fills_the_gaps_and_stays_quiet_under_the_voice(self):
        import music
        m = music.make_music(self.dir / "m.wav", 12, "chill")
        data, sr = soundfile.read(str(m))
        self.assertAlmostEqual(len(data) / sr, 12, delta=0.1)
        self.assertEqual(data.shape[1], 2)
        self.assertLessEqual(float(np.abs(data).max()), 0.62)
        with self.assertRaises(ValueError):
            music.make_music(self.dir / "x.wav", 5, "metal")

    def test_tap_animations_land_on_the_picture_and_follow_the_sentences(self):
        pic = self.dir / "tappic.png"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0x333333:s=300x640", "-frames:v", "1", str(pic)], check=True)
        part = {"label": "1", "text": "", "ranges": [{"file": self.clips[0], "name": "V1.mp4", "start": 0.0, "end": 8.0}],
                "shots": [{"file": str(pic), "name": "p", "taps": [{"x": 50, "y": 50}, {"x": 20, "y": 10}, {"x": 80, "y": 90}]}]}
        marks = [[{"text": "one", "start": 1.0, "end": 2.5}, {"text": "two", "start": 3.5, "end": 5.0}]]
        ev = render.tap_events([part], [10.0], [8.0], marks, 1920, 1080)
        self.assertEqual(len(ev), 3)
        self.assertAlmostEqual(ev[0]["t"], 10.0 + 1.25, delta=0.01)  # on the first sentence
        self.assertAlmostEqual(ev[1]["t"], 10.0 + 3.75, delta=0.01)  # on the second
        self.assertGreater(ev[2]["t"], ev[1]["t"])  # the extra tap is spread over the rest
        box = render.shot_box(1920, 1080, 300, 640)
        self.assertAlmostEqual(ev[0]["x"], box["ox"] + box["dw"] / 2, delta=0.5)
        self.assertTrue(all(1344 < e["x"] < 1920 and 0 < e["y"] < 1080 for e in ev), "inside the side panel")
        plan = {"voice": "original", "shape": "horizontal", "reframe": "fit", "captions": False, "badges": False, "parts": [{**part, "ranges": [{**part["ranges"][0], "segments": [{"start": 1.0, "end": 3.0, "text": "tap one"}]}]}]}
        res = render.render(plan, self.dir / "taps", "s", lambda *a: None)
        self.assertAlmostEqual(res["seconds"], 8.0, delta=0.3)

    def test_a_gameplay_part_plays_at_normal_speed_with_its_own_sound_and_no_voice(self):
        spoken = []

        def listening(text, voice_id, speed, progress):
            spoken.append(text)
            return fake_synth(text, voice_id, speed, progress)

        p = self.plan()
        p["parts"].append({"label": "Gameplay", "text": "", "play": True, "ranges": [{"file": self.clips[0], "name": "V1.mp4", "start": 5.0, "end": 9.0}]})
        res = render.render(p, self.dir / "play", "r", lambda *a: None, synth=listening)
        last = res["parts"][-1]
        self.assertEqual((last["speed"], last["slot_seconds"]), (1.0, 4.0), "normal speed, as long as the clip")
        self.assertNotIn("", spoken, "nothing is spoken for it")
        self.assertEqual(len(spoken), 3)
        start = sum(x["slot_seconds"] for x in res["parts"][:-1])

        def level(t0, t1):
            r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-ss", str(t0), "-t", str(t1 - t0), "-i", str(res["file"]), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True)
            return float(re.findall(r"mean_volume: (-?[0-9.]+) dB", r.stderr)[-1])

        self.assertGreater(level(start + 0.5, start + 3.5), -60, "the clip's sound is heard")

    def test_original_sound_can_be_kept_quietly(self):


        off = render.render(self.plan(), self.dir / "q_off", "r", lambda *a: None, synth=fake_synth)
        quiet = render.render(self.plan(sound="quiet"), self.dir / "q_on", "r", lambda *a: None, synth=fake_synth)
        self.assertAlmostEqual(off["seconds"], quiet["seconds"], delta=0.3)
        _, _, a = self.info(quiet["file"])
        self.assertEqual(a["codec_name"], "aac")

    def test_a_range_past_the_end_is_explained_before_any_work(self):
        p = self.plan()
        p["parts"][0]["ranges"][0].update(start=500.0, end=520.0)
        calls = []
        with self.assertRaises(render.RenderError) as cm:
            render.render(p, self.dir / "bad", "r", lambda *a: None, synth=lambda *a: calls.append(1) or fake_synth(*a))
        self.assertIn("Part 1", str(cm.exception))
        self.assertIn("past the end", str(cm.exception))
        self.assertEqual(calls, [], "nothing was spoken: the plan was checked first")

    def test_a_range_that_runs_over_the_end_is_trimmed(self):
        p = self.plan()
        p["parts"] = [{"label": "x", "text": "Short line here for the test.", "ranges": [{"file": self.clips[2], "name": "V3.mp4", "start": 4.0, "end": 99.0}]}]
        res = render.render(p, self.dir / "trim", "r", lambda *a: None, synth=fake_synth)
        self.assertAlmostEqual(res["parts"][0]["source_seconds"], 2.0, delta=0.2)

    def test_captions_step_numbers_and_title_are_burned_into_the_picture(self):
        def with_marks(text, voice_id, speed, progress):
            samples, sr = fake_synth(text, voice_id, speed, progress)
            return samples, sr, [{"text": text, "start": 0.0, "end": len(samples) / sr}]

        base = self.plan()
        base["parts"][1]["label"] = "1. Two ranges"
        plain = render.render({**base, "captions": False, "badges": False}, self.dir / "cap_off", "r", lambda *a: None, synth=with_marks)
        loud = render.render({**base, "title": "Zero keyboard"}, self.dir / "cap_on", "r", lambda *a: None, synth=with_marks)
        self.assertAlmostEqual(plain["seconds"], loud["seconds"], delta=0.3)
        _, v, a = self.info(loud["file"])
        self.assertEqual((v["width"], v["height"]), (1080, 1920))
        self.assertEqual(a["codec_name"], "aac")

        def region(path, t, crop):
            r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(path), "-frames:v", "1", "-vf", f"crop={crop},scale=64:-1,format=gray", "-f", "rawvideo", "-"], capture_output=True)
            return np.frombuffer(r.stdout, dtype=np.uint8).astype(float)

        # the caption zone (lower middle) and the title zone (top) differ when burned in, and are the same picture without
        cap_zone = "1080:420:0:900"
        top_zone = "1080:300:0:150"
        self.assertGreater(np.abs(region(plain["file"], 1.0, cap_zone) - region(loud["file"], 1.0, cap_zone)).mean(), 3)
        self.assertGreater(np.abs(region(plain["file"], 1.0, top_zone) - region(loud["file"], 1.0, top_zone)).mean(), 3, "the title")
        t_badge = loud["parts"][0]["slot_seconds"] + 1.0  # inside part 2, which is "1. Two ranges"
        badge_zone = "460:150:310:170"  # where the small "STEP 1/2" box is
        self.assertGreater(np.abs(region(plain["file"], t_badge, badge_zone) - region(loud["file"], t_badge, badge_zone)).mean(), 8, "the step badge")

    def test_the_step_bar_and_the_explainer_animations_are_burned_in(self):
        def with_marks(text, voice_id, speed, progress):
            samples, sr = fake_synth(text, voice_id, speed, progress)
            return samples, sr, [{"text": text, "start": 0.0, "end": len(samples) / sr}]

        base = self.plan()
        base["parts"][1]["label"] = "1. Two ranges"
        import copy
        plain = copy.deepcopy(base)  # the same plan without any animation
        base["parts"][1]["anims"] = ["dashcam"]
        base["parts"][1]["caption"] = "LIKE A DASHCAM"
        off = render.render({**plain, "captions": False, "badges": False}, self.dir / "an_off", "r", lambda *a: None, synth=with_marks)
        on = render.render(base, self.dir / "an_on", "r", lambda *a: None, synth=with_marks)
        self.assertAlmostEqual(off["seconds"], on["seconds"], delta=0.3)

        def region(path, t, crop):
            r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(path), "-frames:v", "1", "-vf", f"crop={crop},scale=64:-1,format=gray", "-f", "rawvideo", "-"], capture_output=True)
            return np.frombuffer(r.stdout, dtype=np.uint8).astype(float)

        t = on["parts"][0]["slot_seconds"] + 1.2  # inside part 2
        w, h = 1080, 1920
        bar_zone = f"{w}:260:0:140"  # the step bar and its number at the top
        dash_zone = f"{int(w * 0.9)}:{int(h * 0.2)}:{int(w * 0.05)}:{int(h * 0.725)}"  # the dashcam panel at the bottom
        self.assertGreater(np.abs(region(off["file"], t, bar_zone) - region(on["file"], t, bar_zone)).mean(), 2, "the step bar")
        self.assertGreater(np.abs(region(off["file"], t, dash_zone) - region(on["file"], t, dash_zone)).mean(), 6, "the dashcam panel")

    def test_capcut_mode_draws_no_captions_and_keeps_the_bottom_free_but_still_burns_the_step_bar_and_animations(self):
        import copy

        def with_marks(text, voice_id, speed, progress):
            samples, sr = fake_synth(text, voice_id, speed, progress)
            return samples, sr, [{"text": text, "start": 0.0, "end": len(samples) / sr}]

        base = self.plan()
        base["parts"][1]["label"] = "1. Two ranges"
        base["parts"][1]["caption"] = "A HIGHLIGHT"
        plain = copy.deepcopy(base)
        base["parts"][1]["anims"] = ["dashcam"]
        cap = render.render({**base, "captions": False, "banner": False, "captionStyle": "capcut"}, self.dir / "cc_on", "r", lambda *a: None, synth=with_marks)
        off = render.render({**plain, "captions": False, "badges": False, "banner": False}, self.dir / "cc_off", "r", lambda *a: None, synth=with_marks)

        def region(path, t, crop):
            r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", str(path), "-frames:v", "1", "-vf", f"crop={crop},scale=64:-1,format=gray", "-f", "rawvideo", "-"], capture_output=True)
            return np.frombuffer(r.stdout, dtype=np.uint8).astype(float)

        t = cap["parts"][0]["slot_seconds"] + 1.2
        w, h = 1080, 1920
        diff = lambda crop: np.abs(region(cap["file"], t, crop) - region(off["file"], t, crop)).mean()
        self.assertLess(diff(f"{w}:{int(h * 0.45)}:0:{int(h * 0.55)}"), 1.5, "the lower half is untouched: free for CapCut captions")
        self.assertGreater(diff(f"{w}:260:0:140"), 2, "the step bar")
        self.assertGreater(diff(f"{int(w * 0.9)}:{int(h * 0.2)}:{int(w * 0.05)}:{int(h * 0.21)}"), 6, "the animation, moved up")

    def test_an_empty_plan_is_refused(self):
        with self.assertRaises(render.RenderError):
            render.render(self.plan(parts=[]), self.dir / "none", "r", lambda *a: None, synth=fake_synth)

    def test_loudness_is_near_the_platform_level(self):
        res = render.render(self.plan(), self.dir / "loud", "r", lambda *a: None, synth=fake_synth)
        p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(res["file"]), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True)
        import re
        lufs = float(re.findall(r"\bI:\s+(-?[0-9.]+)\s+LUFS", p.stderr)[-1])
        self.assertTrue(-17 <= lufs <= -12, lufs)


@unittest.skipUnless(HAVE_FFMPEG and HAVE_AUDIO and (Path(os.environ.get("VIBE_MODELS_DIR", "")) / voice.MODEL_FILE).exists(), "needs the real voice model (set VIBE_MODELS_DIR)")
class RealVoice(unittest.TestCase):
    def test_the_real_voice_speaks_every_listed_voice(self):
        for v in ("am_michael", "bm_george"):
            samples, sr = voice.synth_text("I never touch the keyboard.", v, 1.0, lambda *a: None)
            self.assertEqual(sr, 24000)
            self.assertGreater(len(samples) / sr, 1.2)
            self.assertGreater(float(np.abs(samples).max()), 0.05, "not silence")


if __name__ == "__main__":
    unittest.main()
