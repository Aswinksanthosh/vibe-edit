/**
 * The edit plan: what Claude suggests (a table of parts) turned into something the laptop can make.
 *
 *   | Part | Video and time range(s)         | Voice-over line                  |
 *   | Hook | Video 4 0:41-1:10                | My rule: I never touch the keyboard. |
 *   | One  | Video 3 0:04-0:20 + 1:20-1:42    | I turn my laptop on from my phone.   |
 *
 * A screenshot can have tap animations: "Shot 1 tap 50,30 tap 60,80" (percent across and down the picture; the page's tap picker writes these).
 * A part can also show phone screenshots at the side of a landscape video: "Video 4 0:41-1:10 + Shot 2" (Shot 1, 2... in the order they were added).
 * A video is "Video 4" / "V4" (its number in the project text, which is the natural name order) or its file name.
 * A part can add `+ Shot 2` (a phone screenshot at the side) and `+ Anim dashcam` (dashcam, flow, pull, rec, save, upload, delete).
 * Optional lines anywhere:  voice: am_michael   speed: 1.0   sound: off | quiet   reframe: fit | fill   captions: on | spicy | keywords | capcut | off   steps: on | off   banner: on | off   calm: on | off   title: ZERO KEYBOARD   zoom: off | slow | punch   music: off | chill | upbeat   shape: vertical | horizontal | square
 * Nothing here touches a file: the caller gives the list of the project's videos, and only those can be named.
 */

export const VOICES = ['am_michael', 'am_adam', 'am_eric', 'am_liam', 'am_onyx', 'bm_george', 'bm_daniel', 'bm_lewis']
export const VOICE_LABELS = {
  am_michael: 'American, male', am_adam: 'American, male (deeper)', am_eric: 'American, male', am_liam: 'American, male (younger)',
  am_onyx: 'American, male (low)', bm_george: 'British, male', bm_daniel: 'British, male', bm_lewis: 'British, male',
}
/** Not a voice: keep the video's own voice and caption it from its transcript. */
export const OWN_VOICE = 'original'
// The owner's own style (see STYLE.md): a little faster, spicy captions, slow zoom, chill music.
export const DEFAULTS = { voice: 'am_michael', speed: 1.05, sound: 'off', reframe: 'fit', captions: 'spicy', title: '', zoom: 'slow', music: 'chill', badges: 'on', banner: 'on', calm: 'on' }
const MAX_PARTS = 30
const MAX_RANGES = 120
const MAX_LINE = 400
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const T = String.raw`(?:\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?|\d+(?:\.\d+)?)`
// the video is "Video 4", "V4", "#4" or a file name (with or without its extension); it may be left out after a "+"
const SHOT = /^(?:shot|screenshot|image|pic|picture)\s*#?(\d+)((?:\s*(?:tap|@)\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}(?:\.\d+)?)*)$/i
const MAX_TAPS = 6
// `+ Anim dashcam`: a small explainer animation drawn over the part (see anims.py). Fixed names only; the part's own words never reach the drawing code except as captions.
const ANIM = /^anim(?:ation)?\s*[:#]?\s*([a-z]+)$/i
export const ANIMS = { dashcam: 'dashcam', flow: 'flow', routine: 'flow', pull: 'pull', update: 'pull', git: 'pull', rec: 'rec', record: 'rec', replay: 'replay', paddle: 'paddle', paddles: 'paddle', save: 'save', upload: 'upload', delete: 'delete' }
const MAX_ANIMS = 3
// `+ Gameplay`: the clip plays at normal speed with its OWN sound and no voice-over (the line may be empty)
const GAMEPLAY = /^(?:gameplay|game play|original sound|own sound)$/i
// `+ Caps spicy`: this part's spoken words get their own caption style (spicy, keywords or classic), also when the plan says captions: off
const CAPS = /^caps?\s*[:#]?\s*(spicy|keywords|classic|on)$/i
const RANGE = new RegExp(String.raw`^\s*(?:(v(?:ideo)?\s*\d+|#\d+|\S.*?)\s+)?(${T})\s*(?:-|\u2013|\u2014|to)\s*(${T})\s*$`, 'i')

/** "1:10" -> 70, "1:02:03" -> 3723, "42.5" -> 42.5 */
export function seconds(t) {
  const p = String(t).split(':').map(Number)
  return p.reduce((acc, x) => acc * 60 + x, 0)
}

const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["'`*“”]+|["'`*“”]+$/g, '').trim()

/**
 * videos: [{ id, name, path }]. Returns { plan, errors }; `plan` is null when there are errors.
 * options: the page's choices (voice, speed, sound, reframe, shape); lines in the text override them.
 */
export function parsePlan(text, videos, options = {}, shotList = []) {
  const errors = []
  const sorted = [...videos].sort((a, b) => natural.compare(a.name, b.name))
  const opt = { ...DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== '')) }
  const parts = []
  const emptyLines = []
  let ranges = 0

  const refToVideo = (ref, line) => {
    const num = /^(?:v(?:ideo)?\s*|#)(\d+)$/i.exec(ref.trim())
    if (num) {
      const v = sorted[Number(num[1]) - 1]
      if (!v) errors.push(`Line ${line}: there is no Video ${num[1]} in this project (it has ${sorted.length}).`)
      return v ?? null
    }
    const want = ref.trim().toLowerCase()
    const exact = sorted.filter((v) => v.name.toLowerCase() === want)
    const hits = exact.length ? exact : sorted.filter((v) => v.name.toLowerCase().replace(/\.[^.]+$/, '') === want.replace(/\.[^.]+$/, ''))
    if (hits.length !== 1) errors.push(`Line ${line}: ${hits.length ? `"${ref}" matches more than one video` : `no video called "${ref}" in this project`}.`)
    return hits[0] ?? null
  }

  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    const t = raw.trim()
    if (!t) return
    const o = /^(?:[-*]\s*)?(voice|speed|sound|original sound|reframe|shape|captions|badges|steps|step numbers|step bar|banner|highlights|calm|title|zoom|music)\s*[:=]\s*(.+)$/i.exec(t)
    if (o && !t.includes('|')) {
      const k = o[1].toLowerCase().replace('original sound', 'sound').replace(/^(step numbers|step bar|steps)$/, 'badges').replace('highlights', 'banner')
      const v = clean(o[2]).toLowerCase()
      if (k === 'zoom') {
        if (['off', 'slow', 'punch'].includes(v)) opt.zoom = v
        else errors.push(`Line ${line}: zoom must be off, slow or punch.`)
      } else if (k === 'music') {
        if (['off', 'chill', 'upbeat'].includes(v)) opt.music = v
        else errors.push(`Line ${line}: music must be off, chill or upbeat.`)
      } else if (k === 'shape') {
        if (['vertical', 'horizontal', 'square'].includes(v)) opt.shape = v
        else errors.push(`Line ${line}: shape must be vertical, horizontal or square.`)
      } else if (k === 'title') opt.title = titleText(clean(o[2]))
      else if (k === 'captions') {
        if (/^(keywords|key words)$/.test(v)) opt.captions = 'keywords'
        else if (/^(spicy|extra spicy|hot)$/.test(v)) opt.captions = 'spicy'
        else if (/^(capcut|cap cut|later|mine)$/.test(v)) opt.captions = 'capcut' // no captions and no highlighted banner: the owner adds them in CapCut
        else if (/^(on|yes|show|true)$/.test(v)) opt.captions = 'on'
        else if (/^(off|no|hide|false)$/.test(v)) opt.captions = 'off'
        else errors.push(`Line ${line}: captions must be on, spicy, keywords, capcut or off.`)
      } else if (k === 'badges' || k === 'banner' || k === 'calm') {
        if (/^(on|yes|show|true)$/.test(v)) opt[k] = 'on'
        else if (/^(off|no|hide|false)$/.test(v)) opt[k] = 'off'
        else errors.push(`Line ${line}: ${k === 'badges' ? 'steps' : k} must be "on" or "off".`)
      } else if (k === 'voice') {
        if (/^(original|own|my voice|my own voice|own voice)$/.test(v)) opt.voice = OWN_VOICE
        else if (VOICES.includes(v)) opt.voice = v
        else errors.push(`Line ${line}: unknown voice "${v}". Choose one of: ${VOICES.join(', ')}.`)
      } else if (k === 'speed') {
        const n = Number(v)
        if (n >= 0.8 && n <= 1.3) opt.speed = n
        else errors.push(`Line ${line}: speed must be between 0.8 and 1.3.`)
      } else if (k === 'sound') {
        if (/^(off|remove|removed|none|no)$/.test(v)) opt.sound = 'off'
        else if (/^(quiet|quietly|low|keep)$/.test(v)) opt.sound = 'quiet'
        else errors.push(`Line ${line}: sound must be "off" or "quiet".`)
      } else if (k === 'reframe') {
        if (v === 'fit' || v === 'fill') opt.reframe = v
        else errors.push(`Line ${line}: reframe must be "fit" or "fill".`)
      }
      return
    }
    if (!t.includes('|')) return // prose around the table
    const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
    if (cells.length < 2) return
    // the label column is optional: ["Hook", "Video 4 0:41-1:10", "line"] or ["Video 4 0:41-1:10", "line"]
    let label = ''
    let sources
    let script
    let caption = ''
    if (cells.length >= 4) [label, sources, ...script] = cells.slice(0, -1) // a 4th column is the part's own on-screen caption
    else if (cells.length >= 3) [label, sources, ...script] = cells
    else [sources, ...script] = cells
    if (cells.length >= 4) caption = clean(cells[cells.length - 1]).slice(0, 60)
    script = clean(script.join(' | '))
    const pieces = sources.split(/\s*(?:\+|;|&|\band\b)\s*/i).map((p) => p.trim()).filter(Boolean)
    if (!pieces.length || !pieces.some((p) => RANGE.test(p))) return // a header row or a separator row
    if (script.length > MAX_LINE) {
      errors.push(`Line ${line}: the voice-over line is too long (over ${MAX_LINE} letters). Split it into two parts.`)
      return
    }
    const part = { label: clean(label) || String(parts.length + 1), text: script, caption, ranges: [], shots: [], anims: [], caps: '', play: false }
    if (!script && !pieces.some((p) => GAMEPLAY.test(p))) emptyLines.push(line) // fine when the video's own voice is kept, or for a gameplay part
    let current = null
    for (const piece of pieces) {
      if (GAMEPLAY.test(piece)) {
        part.play = true
        continue
      }
      const cp = CAPS.exec(piece)
      if (cp) {
        part.caps = cp[1].toLowerCase() === 'on' ? 'classic' : cp[1].toLowerCase()
        continue
      }
      const an = ANIM.exec(piece)
      if (an) { // "Anim dashcam": an explainer animation over this part
        const name = ANIMS[an[1].toLowerCase()]
        if (!name) errors.push(`Line ${line}: I do not know the animation "${an[1]}". Use one of: ${[...new Set(Object.values(ANIMS))].join(', ')}.`)
        else if (part.anims.length >= MAX_ANIMS) errors.push(`Line ${line}: at most ${MAX_ANIMS} animations on one part.`)
        else if (!part.anims.includes(name)) part.anims.push(name)
        continue
      }
      const sh = SHOT.exec(piece)
      if (sh) { // "Shot 2": a phone screenshot shown at the side of this part
        const s = shotList[Number(sh[1]) - 1]
        if (!s) errors.push(`Line ${line}: there is no Shot ${sh[1]} in this project (it has ${shotList.length}).`)
        else if (!part.shots.some((x) => x.id === s.id)) {
          const taps = [...String(sh[2] ?? '').matchAll(/(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))
          if (taps.some((t) => t.x > 100 || t.y > 100)) errors.push(`Line ${line}: a tap point is a percent of the picture, from 0 to 100.`)
          else if (taps.length > MAX_TAPS) errors.push(`Line ${line}: at most ${MAX_TAPS} taps on one screenshot.`)
          else part.shots.push({ id: s.id, file: s.path, name: s.name, taps })
        }
        continue
      }
      const m = RANGE.exec(piece)
      if (!m) {
        errors.push(`Line ${line}: I could not read "${piece}". Use a video and a time range like "Video 3 0:41-1:10".`)
        continue
      }
      if (m[1]) current = refToVideo(m[1], line)
      else if (!current) errors.push(`Line ${line}: "${piece}" does not say which video.`)
      const [s, e] = [seconds(m[2]), seconds(m[3])]
      if (!(e > s)) errors.push(`Line ${line}: the range ${m[2]}-${m[3]} ends before it starts.`)
      else if (e - s < 0.5) errors.push(`Line ${line}: the range ${m[2]}-${m[3]} is too short.`)
      if (current && e > s) {
        part.ranges.push({ id: current.id, file: current.path, name: current.name, start: s, end: e })
        ranges++
      }
    }
    parts.push(part)
  })

  if (parts.some((p) => p.shots.length) && opt.shape !== 'horizontal') errors.push('Screenshots go on the side of a landscape video. Set the shape to Landscape 16:9 (or remove the Shot parts).')
  if (opt.voice !== OWN_VOICE) for (const l of emptyLines) errors.push(`Line ${l}: this part has no voice-over line.`)
  if (!parts.length && !errors.length) errors.push('I could not find any parts. Paste the table from Claude: one row per part, with a video and time range and the voice-over line.')
  if (parts.length > MAX_PARTS) errors.push(`That is ${parts.length} parts; the most is ${MAX_PARTS}.`)
  if (ranges > MAX_RANGES) errors.push(`That is ${ranges} time ranges; the most is ${MAX_RANGES}.`)
  if (errors.length) return { plan: null, errors: errors.slice(0, 12) }
  const on = opt.captions !== 'off' && opt.captions !== 'capcut'
  return { plan: { voice: opt.voice, speed: opt.speed, sound: opt.sound, reframe: opt.reframe, shape: opt.shape, captions: on, zoom: opt.zoom, music: opt.music, captionStyle: ['spicy', 'keywords', 'capcut'].includes(opt.captions) ? opt.captions : 'classic', badges: opt.badges !== 'off', banner: opt.captions !== 'capcut' && opt.banner !== 'off', calm: opt.calm !== 'off', title: titleText(opt.title), parts }, errors: [] }
}

/** The on-screen title: letters, digits, spaces and a little punctuation, at most 40 characters. */
export const titleText = (s) => String(s ?? '').replace(/[^\p{L}\p{N} !?'&:+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40)

/** A file name that is safe everywhere (letters, digits, spaces, dots, dashes only). */
export const slug = (name) => String(name ?? '').normalize('NFKD').replace(/[^\w .()-]/g, '').replace(/\s+/g, ' ').trim().replace(/^[. ]+/, '').slice(0, 50).trim() || 'reel'
