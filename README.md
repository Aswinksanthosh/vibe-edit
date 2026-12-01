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
