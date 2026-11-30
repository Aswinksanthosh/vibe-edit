import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import vibe  # noqa: E402


class Parsing(unittest.TestCase):
    def test_scenes(self):
        err = "n:0 pts:0 pts_time:0 x\nn:1 pts_time:2.002 y\n n:2 pts_time:4.5 z"
        self.assertEqual(vibe.parse_scenes(err), [2.002, 4.5])

    def test_silence_closed_and_open(self):
        err = ("silence_start: 2.0\nsilence_end: 3.1 | silence_duration: 1.1\n"
               "silence_start: 8.5\n")
        self.assertEqual(vibe.parse_silence(err, 10.0), [(2.0, 3.1), (8.5, 10.0)])

    def test_silence_negative_start(self):
        self.assertEqual(vibe.parse_silence("silence_start: -0.01\nsilence_end: 1.0 | silence_duration: 1.0", 5), [(0.0, 1.0)])

    def test_loudness_takes_summary(self):
        err = "t: 0.4 M: -70 I:  -70.0 LUFS LRA: 0.0 LU\nSummary:\n  Integrated loudness:\n    I:         -15.2 LUFS\n"
        self.assertEqual(vibe.parse_loudness(err), -15.2)
        self.assertIsNone(vibe.parse_loudness("nothing"))

    def test_numbers(self):
        self.assertEqual(vibe.short_number(1234567), "1.2M")
        self.assertEqual(vibe.short_number(999), "999")
        self.assertEqual(vibe.short_number(None), "?")
        self.assertEqual(vibe.clock(65.4), "1:05")


def meta(**over):
    m = dict(title="T", uploader="u", platform="Instagram", posted="2026-11-01", url="https://x", views=1500, likes=20, comments=3,
             caption="hello", width=1080, height=1920, fps=30, duration=30.0, has_audio=True, cuts=[1.0, 3.0, 5.0],
             silence_gaps=[(2.0, 2.6)], loudness=-14.0, transcript={"language": "en", "words": [[0.5, 0.8, "hi"]] * 60,
             "segments": [{"start": 0.5, "end": 4.0, "text": "hi there everyone"}]}, transcript_note=None, frames=None, folder="out/ab")
    m.update(over)
    return m


class CpuOnly(unittest.TestCase):
    def test_cpu_flag_exists_and_is_passed_on(self):
        import inspect

        self.assertIn("force_cpu", inspect.signature(vibe.transcribe).parameters)
        ns = vibe.main.__code__.co_consts  # the parser builds --cpu
        self.assertTrue(any("--cpu" == c for c in ns))


class Privacy(unittest.TestCase):
    def test_history_never_goes_to_github(self):
        lines = [l.strip() for l in (Path(__file__).resolve().parent.parent / ".gitignore").read_text().splitlines()]
        for must in ("out/", "raw/", "exports/", "graphics/work/", "cookies.txt"):  # downloaded videos, transcripts, reports and login cookies stay on the laptop
            self.assertIn(must, lines)


class Captions(unittest.TestCase):
    def ev(self, t, ms, dur, text):
        return {"tStartMs": ms, "dDurationMs": dur, "segs": [{"utf8": text}]}

    def test_json3_becomes_segments_and_words_without_duplicates(self):
        import json as j

        data = {"events": [
            {"tStartMs": 0, "dDurationMs": 100},  # no text
            self.ev(0, 0, 2000, "Stop scrolling right now"),
            self.ev(0, 2000, 10, "\n"),
            self.ev(0, 2000, 2000, "Stop scrolling right now"),  # repeated line
            self.ev(0, 2000, 2000, "this is how you edit"),
            self.ev(0, 4000, 2000, "this is how you edit videos fast"),  # the same line, grown
        ]}
        tr = vibe.parse_json3(j.dumps(data), "en", auto=True)
        self.assertEqual([s["text"] for s in tr["segments"]], ["Stop scrolling right now", "this is how you edit videos fast"])
        self.assertEqual(len(tr["words"]), 11)
        self.assertEqual(tr["words"][0][2], "Stop")
        self.assertIn("auto-generated", tr["source"])
        self.assertEqual(vibe.parse_json3(j.dumps(data), "en", auto=False)["source"], "YouTube captions (written by the creator)")

    def test_too_little_text_or_junk_is_ignored(self):
        self.assertIsNone(vibe.parse_json3("not json", "en", True))
        self.assertIsNone(vibe.parse_json3('{"events": []}', "en", True))
        self.assertIsNone(vibe.parse_json3('{"events": [{"tStartMs": 0, "dDurationMs": 10, "segs": [{"utf8": "hi there"}]}]}', "en", True))

    def test_only_youtube_links_use_captions(self):
        for ok in ("https://www.youtube.com/watch?v=x", "https://youtu.be/x", "https://m.youtube.com/shorts/x"):
            self.assertTrue(vibe.is_youtube(ok), ok)
        for no in ("https://www.instagram.com/reel/x/", "https://evil.com/youtube.com/", "https://notyoutube.com/x"):
            self.assertFalse(vibe.is_youtube(no), no)

    def test_report_names_the_source(self):
        m = dict(title="T", uploader="u", platform="YouTube", posted="", url="https://x", views=None, likes=None, comments=None, caption="", width=1080, height=1920, fps=30, duration=30.0,
                 has_audio=True, cuts=[], silence_gaps=[], loudness=-14.0, transcript={"language": "en", "source": "YouTube captions (auto-generated)", "words": [[0, 1, "a"]] * 30,
                 "segments": [{"start": 0, "end": 1, "text": "a b c"}]}, transcript_note=None, frames=None, folder="out/x")
        self.assertIn("source: YouTube captions (auto-generated)", vibe.build_report(m))


class Progress(unittest.TestCase):
    def test_progress_goes_to_stderr_in_a_fixed_format(self):
        import contextlib
        import io

        err, out = io.StringIO(), io.StringIO()
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(out):
            vibe.progress(42.9, "Measuring")
            vibe.progress(250, "x")
            vibe.progress(-5, "y")
        self.assertEqual(err.getvalue().splitlines(), ["@@PROGRESS 42 Measuring", "@@PROGRESS 100 x", "@@PROGRESS 0 y"])
        self.assertEqual(out.getvalue(), "")


class Cache(unittest.TestCase):
    def test_failed_transcript_is_redone_but_deliberate_skips_are_kept(self):
        self.assertTrue(vibe.needs_redo("x\nTranscript: not available (transcription failed: boom)\n"))
        self.assertTrue(vibe.needs_redo("Transcript: not available (faster-whisper is not installed (run Install.cmd))"))
        self.assertFalse(vibe.needs_redo("Transcript: not available (skipped with --no-transcript)"))
        self.assertFalse(vibe.needs_redo("Transcript: not available (video has no audio)"))
        self.assertFalse(vibe.needs_redo("Transcript:\n[0:00] hello"))


class Report(unittest.TestCase):
    def test_basic(self):
        r = vibe.build_report(meta())
        self.assertIn("1080x1920 vertical", r)
        self.assertIn("3 cuts, 6 cuts/min", r)
        self.assertIn("[0:00] hi there everyone", r)
        self.assertIn("1.5K views", r)

    def test_flags(self):
        r = vibe.build_report(meta(cuts=[5.0], silence_gaps=[(0, 10)], loudness=-30.0))
        self.assertIn("first cut only at 5.0s", r)
        self.assertIn("lots of dead air", r)
        self.assertIn("loudness -30.0", r)

    def test_no_transcript_is_explained(self):
        r = vibe.build_report(meta(transcript=None, transcript_note="faster-whisper is not installed"))
        self.assertIn("Transcript: not available (faster-whisper is not installed)", r)

    def test_long_transcript_is_cut(self):
        segs = [{"start": i, "end": i + 1, "text": " ".join(["w"] * 50)} for i in range(30)]
        r = vibe.build_report(meta(transcript={"language": "en", "words": [[0, 1, "w"]] * 1500, "segments": segs}))
        self.assertIn("more words in transcript.txt", r)
        self.assertLess(r.count("\n["), 15)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
class RealFile(unittest.TestCase):
    def test_synthetic_clip(self):
        d = Path(tempfile.mkdtemp())
        clip = d / "clip.mp4"
        # 3 colour blocks of 2s (2 cuts), a tone with 1s of silence in the middle
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y",
                        "-f", "lavfi", "-i", "color=c=red:s=360x640:d=2:r=25", "-f", "lavfi", "-i", "color=c=blue:s=360x640:d=2:r=25",
                        "-f", "lavfi", "-i", "color=c=green:s=360x640:d=2:r=25", "-f", "lavfi", "-i", "sine=f=440:d=6",
                        "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v];[3:a]volume=enable='between(t,2,3)':volume=0[a]",
                        "-map", "[v]", "-map", "[a]", "-shortest", "-pix_fmt", "yuv420p", str(clip)], check=True)
        info = vibe.probe(clip)
        self.assertEqual((info["width"], info["height"]), (360, 640))
        self.assertAlmostEqual(info["duration"], 6.0, delta=0.2)
        self.assertEqual(len(vibe.measure_cuts(clip)), 2)
        gaps, loud = vibe.measure_audio(clip, info["duration"])
        self.assertEqual(len(gaps), 1)
        self.assertAlmostEqual(gaps[0][1] - gaps[0][0], 1.0, delta=0.15)
        self.assertIsNotNone(loud)
        self.assertIsNotNone(vibe.contact_sheet(clip, info["duration"], d / "f.jpg"))
        shutil.rmtree(d)



@unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
class AudioLoading(unittest.TestCase):
    def test_load_audio_is_16khz_mono_floats(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("needs numpy")
        d = Path(tempfile.mkdtemp())
        clip = d / "tone.mp4"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=2:r=10", "-f", "lavfi", "-i", "sine=f=440:d=2",
                        "-shortest", "-pix_fmt", "yuv420p", str(clip)], check=True)
        a = vibe.load_audio(clip)
        self.assertEqual(a.dtype.name, "float32")
        self.assertAlmostEqual(len(a) / 16000, 2.0, delta=0.15)
        self.assertGreater(float(abs(a).max()), 0.1)
        shutil.rmtree(d)

    def test_no_audio_is_an_error_not_a_crash(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("needs numpy")
        d = Path(tempfile.mkdtemp())
        clip = d / "silent.mp4"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1:r=10", "-pix_fmt", "yuv420p", str(clip)], check=True)
        with self.assertRaises(RuntimeError):
            vibe.load_audio(clip)
        shutil.rmtree(d)


if __name__ == "__main__":
    unittest.main()
