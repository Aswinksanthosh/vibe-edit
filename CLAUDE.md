# vibe-edit: rules for Claude (token-saving contract)

The owner uses the Claude Pro plan and wants to spend as few tokens as possible. Everything here is free software on their Windows laptop (RTX 4060).

- **Never open video files.** To learn about a video (a link from Instagram/YouTube/TikTok, or a file) run `vibe analyze <link-or-file>` and read only what it prints: a ~600-token text report (stats, cuts per minute, silence, loudness, transcript with timestamps).
- Only add `--frames` when the owner asks about looks (lighting, framing, text on screen). It makes one small picture with 6 frames; open `frames.jpg` once, not repeatedly.
- Re-running is free: a saved report is shown again unless `--force` is given. Do not re-read `transcript.txt` unless the report says words were cut off and you need them.
- Speech is English by default; for Malayalam use `--lang ml` (slower, uses the large model).
- Instagram can ask for a login: use `--cookies-from-browser firefox` (Chrome on Windows often blocks it).
- Judge "good or bad" yourself from the report. The Notes line is only a rule-of-thumb hint, not a verdict. Be short and concrete: hook, pacing, script, audio.
- Ask the owner short questions before building anything big; they prefer a back-and-forth over long guesses.

Code: `vibe.py` (one file, standard library + yt-dlp + faster-whisper). Tests: `python -m unittest discover -s tests`. Windows files `*.cmd` stay ASCII with CRLF (`.gitattributes`).

Planned next steps: style sheet from 3-5 reference reports, silence/mistake cutting with ffmpeg, captions, zooms, music, and (last, optional) a phone page modelled on the owner's RemotePc project.
