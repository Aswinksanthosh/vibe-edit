# vibe-edit

Edit videos by talking to Claude, using only free tools, and spend very few tokens.

**Step 1: link or file in, short text report out.** From the laptop (`vibe analyze`) or from your phone (the Vibe Edit page below).

```
vibe analyze https://www.instagram.com/reel/XXXX/
vibe analyze "C:\Videos\my clip.mp4" --frames
vibe analyze <link> --lang ml           # Malayalam speech
vibe analyze <link> --cookies-from-browser firefox   # when a site asks for a login
```

You get: title, uploader, views, length, cuts per minute, silence, loudness, speaking speed, the first words (the hook) and a timestamped transcript. Claude reads about 600 tokens instead of watching a video.

## From your phone

Install.cmd also starts a small **Vibe Edit** page on the laptop (reachable only through Tailscale) and ends with a **QR code**. Scan it with the phone (Tailscale app signed in), then **Add to Home screen** (orange icon).

1. Paste a reel / YouTube / TikTok link, choose English or Malayalam, tap **Analyze**.
2. The laptop does the work. A **progress bar** shows the step (downloading, measuring, transcribing) and a **Stop** button ends it. You can close the page and come back; it keeps going. The first run of each language downloads a speech model (English about 0.5 GB, Malayalam about 3 GB), which is why it can sit at "Loading the speech model" for minutes.
3. The report appears; **Copy report** puts it on the clipboard for a Claude chat. Earlier reports are listed below: tap one to open it, **✕** deletes one (with its downloaded video), **Clear all** deletes everything.

Only `http(s)` links to known video sites are accepted (never a file path or a home-network address), one video at a time. More phones: **Pair-Phone.cmd**. Remove the phone page: **Uninstall.cmd**. Sites and port: `%USERPROFILE%\.vibeedit\config.json` (`port`, `allow`, `videoHosts`). Log: `%USERPROFILE%\.vibeedit\edit.log`.

After a Pull from the Vibe Hub page, use **Services > Restart** on **Vibe Edit** so the phone page runs the new code.

## Projects

The **Projects** tab is the home of the page. Nothing is analysed automatically.

1. **Create project**: a name, and the shape (vertical 9:16, horizontal 16:9 or square), chosen each time.
2. **Each project has its own folder on the laptop**: `Documents\VibeEdit\Projects\<project name>` (made when you create the project; the page shows the exact path). Copy your videos into it any way you like, for example **over a USB cable from your phone**. Then open the project, tap **Add video** and **Refresh**: it lists **only the videos in that folder** (and one level of sub-folders), with a search box. Videos already added are marked. Tick some and tap **Add**. The originals stay where they are and are **never changed or deleted** (they are linked into the project, which needs no extra disk space, or copied if that is not possible). **Add a video from phone** on the same panel uploads from your gallery instead.
3. **Select** shows tick boxes and a bar on top: **Analyze** (adds the videos to the analysis queue, English or Malayalam), **Move** to another project or Unsorted, **Delete**. The reports for analysed videos are under Links, Earlier reports.
   **The analysis queue runs on the laptop**, not in the phone's browser, so it keeps going when you lock the phone, lose signal or close the page; reopen the page and the panel shows where it is. Videos are analysed one at a time. A video that fails is **tried again by itself** (3 attempts; the last one uses the **CPU only**, in case the graphics card was the problem). A video whose report was made but whose **speech-to-text failed** counts as a failure too, and is retried. After 3 failures the list shows the reason, and **Retry failed** gives it 3 fresh attempts. **Stop** ends the queue; **Clear** removes finished entries. The queue is saved in `raw/queue.json`, so if this program restarts it carries on with what was waiting. You can also run one by hand with `vibe analyze <file> --cpu`.
   **Copy everything for Claude** (in the project): one button that copies the reports of ALL the videos in the project as a single text: a header (project, shape, how many videos are analysed), your optional line *What is this video about?*, a short request (best structure, which parts of which video to use with timestamps, a clearer rewritten English script), then each video's length, pace, silence and timestamped transcript, in natural name order (Part 2 before Part 10). Videos not analysed yet are listed as "not analysed yet". It shows about how many tokens it is. Each video row says *analyzed ✓* or *not analyzed*; **tap a video** to see its report (with a Copy report button). The text is built only from reports that already exist (it never analyses anything) and has **no local file paths** (the same cleaning applies to every report the page shows). Paste it into a Claude chat.
4. Videos uploaded before projects existed show as **Unsorted videos**: select them and Move them into a project. Deleting a project keeps its videos as Unsorted. **Rename project** and **Delete project** are at the bottom.

Projects are labels (in `raw/projects.json` and on each video); moving a video between projects changes only its label. Settings (`%USERPROFILE%\\.vibeedit\\config.json`): `projectsFolder` to keep the project folders somewhere else (e.g. `D:\\VibeEdit`), and `videoFolders` for optional extra folders offered in every project (empty by default). Deleting a project keeps its folder and files.

## Upload videos from your phone

On the phone page, **Choose videos from this phone** picks one or more videos (mp4, mov, m4v, mkv, webm, 3gp, avi) from your gallery and copies them to the laptop, with a progress bar per video.

- They are sent in 8 MB pieces. If the connection drops (mobile data), it retries and **carries on from where it stopped**. If the page was closed, choose the same file again and it resumes.
- Keep the page open and the screen on while it uploads: phones pause web pages when the screen turns off (the page is plain http over Tailscale, so it cannot keep the screen awake by itself).
- Uploaded videos are listed under **Your videos** with **Analyze** (same report as a link, titled with the video's name) and **✕** to delete. Unfinished uploads older than a week are cleaned up.
- They are kept in the `raw/` folder inside vibe-edit (ignored by Git, never pushed). Settings (`%USERPROFILE%\.vibeedit\config.json`): `uploadDir` for another folder (e.g. `D:\\Videos`), `maxUploadMB` for the size limit (default 4096). The laptop needs free space for the file.
- Safety: only video file types, the stored name is a random id (the phone's file name is only display text), and the phone refers to a file by its id, never a path.
- On a computer's browser you can also drag and drop files onto the page.

## Voice-over and "Make the video"

Replace your own voice with a clearer English voice-over, and cut the video to match, all free and on the laptop.

1. In a project, tap **Copy everything for Claude**, paste it into a Claude chat, and say what the video is about and how long it should be. Claude answers with a table (the project text asks for exactly this form):

   | Part | Video and time range(s) | Voice-over line |
   |---|---|---|
   | Hook | Video 4 0:41-1:04 | My rule is simple: I never touch the keyboard. |
   | One | Video 3 0:08-0:20 + 1:27-1:42 | I turn my laptop on from my phone. |

   "Video N" is the number in the project text (natural name order); a file name works too, and a second range after `+` can leave the video out. Optional lines anywhere: `voice: am_michael`, `speed: 1.0` (0.8 to 1.3), `sound: off | quiet`, `reframe: fit | fill`, `zoom: off | slow | punch`, `music: off | chill | upbeat` (a simple track made on the laptop), `captions: on | spicy | keywords | off` (keywords = only the loud words, not the whole script), and an optional 4th table column with your own on-screen caption for that part (shown instead of the spoken words), `title: TEXT`, `voice: original` (keep each video's own voice at normal speed and caption it from its saved transcript; the voice-over column can then stay empty, and each video must be analysed first), `shape: vertical | horizontal | square` (overrides the project's shape, e.g. `horizontal` for a 5-minute YouTube video).
2. Paste it into **Make the video**, pick a voice, whether to remove the original sound or **keep it quietly**, the voice speed, and **whole picture with blurred sides** (nothing cropped) or **fill the screen**. Tap **Make the video**.
3. For each part the laptop speaks the line, plays the video range faster or slower (never below 0.8x or above 8x) so it lasts exactly as long as the voice, holds the last frame if the video is too short, joins everything at the project's shape (9:16, 16:9 or 1:1) and sets the loudness to -14 LUFS. A mistake in the plan (an unknown video, a range past the end) is explained in plain words before anything is made.
4. The video appears under **Graphics, Made by the laptop**: Play it, then Download it. The summary shows how long each part's voice is and how fast its video was played, so you can see which parts are too fast and shorten them.

**Built-in retention tools (on by default):** the app burns in **big word-by-word captions** (2 to 3 words at a time, the spoken word highlighted in yellow, timed from the voice itself, so no speech recognition is needed), **step numbers** ("STEP 3/9", from part labels that start with a number such as `3. Record`), and an optional **title** on the first part (`title: ZERO KEYBOARD`). Switch them off with `captions: off` or the page's Captions menu. The font is Anton (SIL Open Font License, in `assets/fonts`), so it looks the same everywhere. Text can never carry styling codes.

**Voice test** (Graphics tab) says one sentence in several free male voices so you can play them and choose. The voices are **Kokoro** (an open model that runs on the **CPU**, so it works with the NVIDIA card off); nothing is sent anywhere. The first use installs two small Python packages and downloads the voice (about 120 MB, into `%USERPROFILE%\.vibeedit\models`). Speaking takes a few seconds per line; encoding a 75 s vertical video takes a few minutes on the CPU. Length is set by the voice: about 2.7 words per second, so roughly 175 words is a 70 second video.

## Motion graphics (HyperFrames)

Animated titles, name tags, popups and emoji or pictures (a lion, arrows ...) are made with [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache-2.0, free): a web page with a timeline, rendered to video on your laptop. Claude can write the animation from a plain description; no video goes through Claude.

**Try it:** on the phone page tap **Run the graphics test**. It renders a 3-second animated title (lion, text, orange pill) three ways into `exports/`:
1. a normal video with a dark background,
2. the same on pure green (in CapCut: overlay, then Chroma key, pick the green),
3. a WebM with a transparent background (some editors, maybe CapCut, may show black instead: that is what the test finds out).

Then **Play** or **Download** them under **Made by the laptop**. The first run downloads a small Chrome and the animation library (a few minutes); after that it takes about a minute.

- Needs Node.js 22.19 or newer (Install.cmd installs it). HyperFrames is pinned to one version, and its usage reporting (telemetry) is switched off for every run.
- Everything stays on the laptop (`exports/` and `graphics/work/` are ignored by Git). You can also run it by hand: `node graphics/test.mjs`.
- Tested on Linux (renders, transparent WebM verified); not yet on your Windows laptop.

## Speed and privacy

- **YouTube links** use the video's own captions when it has them (a second, no speech-to-text). Add `--whisper` to force Whisper. Instagram and TikTok have no public transcript, so Whisper runs on your GPU; the first run of a language downloads its model.
- **Everything stays on the laptop**: uploaded videos are in `raw/` and downloaded videos, transcripts and reports are in `out/` (both ignored by Git, so they can never be pushed), and the phone page's settings and keys are in `%USERPROFILE%\.vibeedit`. Nothing is uploaded anywhere except the download of the video itself from its site.

## Install (Windows)

Double-click **Install.cmd** and say yes to the administrator question (once, for the firewall rule). It installs Python, ffmpeg and Node.js with winget if missing, then yt-dlp and faster-whisper in a private `.venv`, starts the phone page at every sign-in, and shows the QR code. Run it again any time to repair or restart. `vibe doctor` checks the tools.

## What runs where

| Job | Tool (all free) |
|---|---|
| Download from YouTube, Instagram, TikTok ... | yt-dlp |
| Speech to text on your GPU (CPU if needed) | faster-whisper |
| Cuts, silence, loudness, frames | ffmpeg |

Tests: `python -m unittest discover -s tests` (the tool) and `cd phone` then `node --test` (the phone page).

## Sync from another laptop

**Projects, then Sync from another laptop** copies what this laptop is missing (projects, uploaded videos, reports, finished videos) from your other laptop over Tailscale, with no USB drive. On the laptop that HAS the files tap **Make a link for the other laptop** and copy it. On the laptop that needs them tap **Add a laptop**, paste the link, then **Sync now**. It never deletes anything and never replaces a newer file; run it on the other laptop too for both ways. Downloaded reference videos and the original project folders are only copied when you tick them.
