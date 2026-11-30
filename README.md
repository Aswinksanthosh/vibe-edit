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

## Speed and privacy

- **YouTube links** use the video's own captions when it has them (a second, no speech-to-text). Add `--whisper` to force Whisper. Instagram and TikTok have no public transcript, so Whisper runs on your GPU; the first run of a language downloads its model.
- **Everything stays on the laptop**: downloaded videos, transcripts and reports are in the `out/` folder (ignored by Git, so it can never be pushed), and the phone page's settings and keys are in `%USERPROFILE%\.vibeedit`. Nothing is uploaded anywhere except the download of the video itself from its site.

## Install (Windows)

Double-click **Install.cmd** and say yes to the administrator question (once, for the firewall rule). It installs Python, ffmpeg and Node.js with winget if missing, then yt-dlp and faster-whisper in a private `.venv`, starts the phone page at every sign-in, and shows the QR code. Run it again any time to repair or restart. `vibe doctor` checks the tools.

## What runs where

| Job | Tool (all free) |
|---|---|
| Download from YouTube, Instagram, TikTok ... | yt-dlp |
| Speech to text on your GPU (CPU if needed) | faster-whisper |
| Cuts, silence, loudness, frames | ffmpeg |

Tests: `python -m unittest discover -s tests` (the tool) and `cd phone` then `node --test` (the phone page).
