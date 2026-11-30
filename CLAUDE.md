# vibe-edit: rules for Claude (token-saving contract)

The owner uses the Claude Pro plan and wants to spend as few tokens as possible. Everything here is free software on their Windows laptop (RTX 4060).

- **Never open video files.** To learn about a video (a link from Instagram/YouTube/TikTok, or a file) run `vibe analyze <link-or-file>` and read only what it prints: a ~600-token text report (stats, cuts per minute, silence, loudness, transcript with timestamps).
- Only add `--frames` when the owner asks about looks (lighting, framing, text on screen). It makes one small picture with 6 frames; open `frames.jpg` once, not repeatedly.
- Re-running is free: a saved report is shown again unless `--force` is given. Do not re-read `transcript.txt` unless the report says words were cut off and you need them.
- Speech is English by default; for Malayalam use `--lang ml` (slower, uses the large model).
- Instagram can ask for a login: use `--cookies-from-browser firefox` (Chrome on Windows often blocks it).
- Judge "good or bad" yourself from the report. The Notes line is only a rule-of-thumb hint, not a verdict. Be short and concrete: hook, pacing, script, audio.
- **History stays on the laptop, never in GitHub** (owner's rule): downloaded videos, transcripts and reports live in `out/` (git-ignored), settings and phone keys in `%USERPROFILE%\\.vibeedit`. Never commit `out/`, `raw/` (uploaded videos), cookies or anything from them; never add a feature that uploads them.
- YouTube links use the video's own captions when it has them (fast, free; `--whisper` forces Whisper). Instagram and TikTok have no public transcript, so Whisper runs on the laptop.
- Ask the owner short questions before building anything big; they prefer a back-and-forth over long guesses.

Code: `vibe.py` (one file, standard library + yt-dlp + faster-whisper). Tests: `python -m unittest discover -s tests`.

Phone page (`phone/`, plain Node 20+, no npm packages, port 8802, Windows task `VibeEdit`): a paired phone sends a video link, the laptop runs `vibe analyze`, the phone shows the report. Rules: a phone may only send `http(s)` links to allow-listed video sites, never a path; the link goes to the command as one argument after `--`; one job at a time; page has no inline script/style, text only via `textContent`. `phone/src/{auth,net,fsutil,qr}.mjs` and `vendor/qrcode.mjs` come from the owner's RemotePc repo (credit in `THIRD-PARTY.md`; never edit the vendor file). Uploads (`phone/src/uploads.mjs`, route `/upload/piece`): chunked, exact-offset, resumable; stored as `<random id><extension>` in `raw/`; a phone refers to a file only by its 12-hex id and the analyzer is only ever given a path the SERVER chose (`/api/analyze-file`). Keep the extension allow-list, size limit and free-space check. The installer `install.ps1` cannot be run on Linux: say plainly when a change to it is untested. The owner does not want RemotePc itself changed from here. Windows files `*.cmd` stay ASCII with CRLF (`.gitattributes`).

Planned next steps: style sheet from 3-5 reference reports, silence/mistake cutting with ffmpeg, captions, zooms, music. The phone page exists (see above); an optional "use my Firefox login" switch for Instagram and clip upload from the phone are not built yet.
