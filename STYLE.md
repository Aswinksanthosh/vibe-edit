# The owner's video style

Claude: read this before writing a plan, a script or captions for the owner. It is what they liked (the "ZERO KEYBOARD" video, Dec 2026). The page and `phone/src/plan.mjs` already default to these options (`DEFAULTS`).

## How the video feels
- Fast paced. Full version about 5 minutes (about 800-850 spoken words at the AI voice's speed), plus a 1-minute cut of the best lines.
- Hook first: show the result, then promise ("you'll understand it in five minutes"). End with a short recap, "comment setup" and one question for the comments.
- One picture (comparison) for every hard idea, in plain English: TV remote, dashcam, private hallway, moving truck, robot editor. No jargon without a picture. Short sentences, questions to the viewer.
- Explain a feature first (what it is), then when you need it.

## Plan options (the owner's defaults)
- `captions: spicy`, `zoom: slow`, `music: chill`, `speed: 1.05`, the local AI voice.
- A 4th column gives each part its own caption: 2-5 words, UPPERCASE, loud, not a copy of the voice line (at most 60 letters).
- Voice line at most 400 letters; make the voice about 75% as long as the clip so the video is sped up only about 1.0-1.5x (about 2.75 words per second at speed 1.05).
- Screenshots (`+ Shot N`, several per part are shown one after another) only with `shape: horizontal`; otherwise `shape: vertical`. No tap animations unless the owner asks.

## Animations the owner asked for (use them)
- Numbered part labels ("1. Start") make the step progress bar with the sliding number: use one label number per step.
- The part's 4th column is the highlighted banner; the spoken words are always captioned.
- `+ Anim dashcam` on the part that explains instant replay (second progress bar: the last minute lights up when the paddle is pressed and becomes a saved clip; it says it is NVIDIA only). Say it in the voice too: NVIDIA's instant replay only works on NVIDIA graphics cards.
- `+ Anim flow` on the recap (play, record, save, upload, delete: say those words in that order), `+ Anim pull` on the update button part, `+ Anim rec` / `save` / `upload` / `delete` for the moment the voice says it.

## What the owner dislikes (seen in a real render)
- Spoken captions hiding the phone or the TV in the footage: use `captions: off` and give only the instant replay part `+ Caps spicy`.
- Numbers in the step bar: use the icons (they appear when the step is reached).

## Captions and CapCut
- The owner may add captions in CapCut (better styles and icons). Then the plan says `captions: capcut`: no spoken captions and no highlighted banner from Vibe Edit; the step bar and the animations stay (they move up so the bottom is free). Finish in CapCut LAST: Vibe Edit first, CapCut on top, never the other way round.
- Too many things at once is tiring: one focus at a time. While an animation plays, only key words are captioned (`calm`); in CapCut keep captions to 1-2 words at the bottom third.
- Title: "PC CONSOLE SETUP" (long titles break into two lines automatically).

## Facts about the owner's setup (never claim anything else)
- The laptop cannot be turned on from the phone. The owner presses the power button.
- The laptop does not switch the TV to HDMI. The owner does that by hand.
- The laptop does not turn itself off. The owner shuts it down from the phone (Remote PC power menu).
- Instant replay is saved with a shortcut mapped to the gamepad's back paddles (hold one button + press both paddles turns instant replay on). Always mention the gamepad shortcut when talking about saving a replay.
- No clips of the owner's hands or face (they do not like them): when a clip shows them, cut it or use another range.
- Anything the owner has not said (numbers, "for months"...) is not written as a fact; ask first.
