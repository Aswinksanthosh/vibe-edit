# vibe-edit

Edit videos by talking to Claude, using only free tools, and spend very few tokens.

**Step 1 (this version): link or file in, short text report out.**

```
vibe analyze https://www.instagram.com/reel/XXXX/
vibe analyze "C:\Videos\my clip.mp4" --frames
vibe analyze <link> --lang ml           # Malayalam speech
vibe analyze <link> --cookies-from-browser firefox   # when a site asks for a login
```

You get: title, uploader, views, length, cuts per minute, silence, loudness, speaking speed, the first words (the hook) and a timestamped transcript. Claude reads about 600 tokens instead of watching a video.

## Install (Windows)

Double-click **Install.cmd**. It installs Python and ffmpeg with winget, then yt-dlp and faster-whisper in a private `.venv`. Run it again any time; it skips what exists. `vibe doctor` checks everything.

## What runs where

| Job | Tool (all free) |
|---|---|
| Download from YouTube, Instagram, TikTok ... | yt-dlp |
| Speech to text on your GPU (CPU if needed) | faster-whisper |
| Cuts, silence, loudness, frames | ffmpeg |

Tests: `python -m unittest discover -s tests`.
