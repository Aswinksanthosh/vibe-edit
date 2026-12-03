import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { DEFAULTS, OWN_VOICE, VOICES, parsePlan, seconds, slug } from '../src/plan.mjs'

const names = ['87188', '87195', '87198', '87199', '87201', '87202', '87203', '87204']
const videos = names.map((n, i) => ({ id: `id${i}`.padEnd(12, '0'), name: `${n}.mp4`, path: `/raw/${n}.mp4` }))
// shuffled on purpose: "Video N" is the number in natural name order, not the order they are listed
const shuffled = [...videos].reverse()

// the table exactly as it was suggested in the chat
const TABLE = `## Parts to use, in order
| Part | Source and time | Voice-over |
|---|---|---|
| Hook | V4 0:41-1:10 | "My rule: I never touch the keyboard." |
| 1. Power on | V3 0:04-0:20 + 1:20-1:42 | "I turn my laptop on from my phone, and everything starts by itself." |
| 2. Control | V3 1:43-2:01 + 2:33-2:53 | "Switch Steam accounts, change the sound output, pick performance mode. All from one page." |
| 3. Record | V4 1:21-1:44 + V8 0:12-0:33 | "Instant replay is always recording. When something cool happens, I tap save and keep the last minute." |
| 3b. Payoff | V1 0:52-1:26 | "Two hours of gameplay becomes three minutes. I save time and storage." |
| End | V4 1:04-1:10 | "Don't touch the keyboard." |

## Skip
- V5: mostly retries.`

describe('time', () => {
  test('minutes and seconds, hours, plain seconds', () => {
    assert.equal(seconds('1:10'), 70)
    assert.equal(seconds('0:04'), 4)
    assert.equal(seconds('1:02:03'), 3723)
    assert.equal(seconds('42.5'), 42.5)
    assert.equal(seconds('2:09.5'), 129.5)
  })
})

describe('reading the plan', () => {
  test('the table from the chat: header, separator and prose are ignored; each row becomes a part', () => {
    const { plan, errors } = parsePlan(TABLE, shuffled)
    assert.deepEqual(errors, [])
    assert.deepEqual(plan.parts.map((p) => p.label), ['Hook', '1. Power on', '2. Control', '3. Record', '3b. Payoff', 'End'])
    assert.equal(plan.parts[0].text, 'My rule: I never touch the keyboard.', 'quotes around the line are removed')
    assert.deepEqual(plan.parts[0].ranges, [{ id: videos[3].id, file: '/raw/87199.mp4', name: '87199.mp4', start: 41, end: 70 }])
    assert.deepEqual(plan.parts[1].ranges.map((r) => [r.name, r.start, r.end]), [['87198.mp4', 4, 20], ['87198.mp4', 80, 102]], 'a second range without a video keeps the previous video')
    assert.deepEqual(plan.parts[3].ranges.map((r) => r.name), ['87199.mp4', '87204.mp4'], 'two ranges, two videos')
    assert.equal(plan.parts[2].ranges.length, 2)
    assert.deepEqual([plan.voice, plan.speed, plan.sound, plan.reframe], [DEFAULTS.voice, DEFAULTS.speed, 'off', 'fit'])
    assert.deepEqual([plan.captions, plan.badges, plan.title], [true, true, ''], 'captions and step numbers are on by default')
  })
  test('"Video 3", "#3" and the file name all work, with or without the extension', () => {
    const txt = '| Video 3 0:10-0:20 | a |\n| #3 0:10-0:20 | b |\n| 87198.mp4 0:10-0:20 | c |\n| 87198 0:10-0:20 | d |\n| v3 10-20 | e |'
    const { plan, errors } = parsePlan(txt, videos)
    assert.deepEqual(errors, [])
    assert.ok(plan.parts.every((p) => p.ranges[0].name === '87198.mp4' && p.ranges[0].start === 10 && p.ranges[0].end === 20))
    assert.deepEqual(plan.parts.map((p) => p.text), ['a', 'b', 'c', 'd', 'e'])
  })
  test('file names with spaces, other dashes and the word "to"', () => {
    const vs = [{ id: 'a'.repeat(12), name: 'Part 1.mp4', path: '/x/a.mp4' }, { id: 'b'.repeat(12), name: 'Part 10.mp4', path: '/x/b.mp4' }]
    const { plan, errors } = parsePlan('| Part 1.mp4 0:05 – 0:09 | one |\n| Part 10 1:00 to 1:08 | two |\n| Video 2 2:00—2:05 | three |', vs)
    assert.deepEqual(errors, [])
    assert.deepEqual(plan.parts.map((p) => [p.ranges[0].name, p.ranges[0].start, p.ranges[0].end]), [['Part 1.mp4', 5, 9], ['Part 10.mp4', 60, 68], ['Part 10.mp4', 120, 125]])
  })
  test('options in the text override the page\'s choices, which override the defaults', () => {
    const t = 'voice: bm_george\nspeed: 1.1\nsound: quiet\nreframe: fill\n| Video 1 0:00-0:05 | hi |'
    assert.deepEqual((({ voice, speed, sound, reframe }) => ({ voice, speed, sound, reframe }))(parsePlan(t, videos).plan), { voice: 'bm_george', speed: 1.1, sound: 'quiet', reframe: 'fill' })
    const page = parsePlan('| Video 1 0:00-0:05 | hi |', videos, { voice: 'am_liam', speed: 0.9, sound: 'quiet', reframe: 'fill', shape: 'vertical' }).plan
    assert.deepEqual([page.voice, page.speed, page.sound, page.reframe, page.shape], ['am_liam', 0.9, 'quiet', 'fill', 'vertical'])
    assert.equal(parsePlan('voice: am_adam\n| Video 1 0:00-0:05 | hi |', videos, { voice: 'am_liam' }).plan.voice, 'am_adam')
    assert.equal(parsePlan('sound: Remove\n| Video 1 0:00-0:05 | hi |', videos, { sound: 'quiet' }).plan.sound, 'off')
  })
  test('captions can be switched off and a title set, in the text or from the page; the title is kept plain', () => {
    const r = parsePlan('captions: off\ntitle: Zero <b>keyboard</b>!\n| Video 1 0:00-0:05 | hi |', videos).plan
    assert.deepEqual([r.captions, r.badges, r.title], [false, true, 'Zero bkeyboardb!'], 'captions off keeps the step bar')
    const p = parsePlan('| Video 1 0:00-0:05 | hi |', videos, { captions: 'off', title: '{\\fs500} ZERO  KEYBOARD ' + 'x'.repeat(80) }).plan
    assert.equal(p.captions, false)
    assert.ok(p.title.length <= 40 && !/[{}\\]/.test(p.title), p.title)
    assert.match(parsePlan('captions: maybe\n| Video 1 0:00-0:05 | hi |', videos).errors[0], /captions must be/)
    assert.equal(parsePlan('step numbers: off\n| Video 1 0:00-0:05 | hi |', videos).plan.badges, false)
    assert.equal(parsePlan('steps: off\n| Video 1 0:00-0:05 | hi |', videos).plan.badges, false)
  })
  test('mistakes are reported with their line number and a plain explanation; nothing is made', () => {
    const cases = [
      ['| Video 9 0:00-0:05 | hi |', /Line 1: there is no Video 9 in this project \(it has 8\)/],
      ['| nothing.mp4 0:00-0:05 | hi |', /no video called "nothing\.mp4"/],
      ['| Video 1 0:20-0:10 | hi |', /ends before it starts/],
      ['| Video 1 0:20-0:20.2 | hi |', /too short/],
      ['| Video 1 0:00-0:05 |  |', /no voice-over line/],
      ['| Video 1 0:00-0:05 | ' + 'x'.repeat(401) + ' |', /too long/],
      ['voice: robot\n| Video 1 0:00-0:05 | hi |', /unknown voice "robot"/],
      ['speed: 3\n| Video 1 0:00-0:05 | hi |', /between 0\.8 and 1\.3/],
      ['sound: loud\n| Video 1 0:00-0:05 | hi |', /"off" or "quiet"/],
      ['reframe: stretch\n| Video 1 0:00-0:05 | hi |', /"fit" or "fill"/],
      ['| 0:00-0:05 | hi |', /does not say which video/],
      ['just some words', /could not find any parts/],
      ['', /could not find any parts/],
    ]
    for (const [text, re] of cases) {
      const r = parsePlan(text, videos)
      assert.equal(r.plan, null, text.slice(0, 30))
      assert.match(r.errors.join('\n'), re, text.slice(0, 40))
    }
    assert.match(parsePlan('| Video 1 0:00-0:05 | a |\n| Video 9 0:00-0:05 | b |', videos).errors[0], /^Line 2:/)
  })
  test('the shape can be set in the plan (it overrides the project\'s shape), and only to a real shape', () => {
    assert.equal(parsePlan('shape: horizontal\n| Video 1 0:00-0:05 | hi |', videos, { shape: 'vertical' }).plan.shape, 'horizontal')
    assert.equal(parsePlan('| Video 1 0:00-0:05 | hi |', videos, { shape: 'square' }).plan.shape, 'square')
    assert.match(parsePlan('shape: wide\n| Video 1 0:00-0:05 | hi |', videos).errors[0], /vertical, horizontal or square/)
  })
  test('with your own voice, the voice-over line can be left out; otherwise it cannot', () => {
    const row = '| Hook | Video 1 0:00-0:05 | |'
    const ok = parsePlan('voice: my voice\n' + row, videos)
    assert.deepEqual(ok.errors, [])
    assert.equal(ok.plan.voice, OWN_VOICE)
    assert.equal(ok.plan.parts[0].text, '')
    assert.match(parsePlan(row, videos).errors[0], /no voice-over line/)
    assert.equal(parsePlan(row, videos, { voice: OWN_VOICE }).plan.voice, OWN_VOICE, 'the page can choose it too')
  })
  test('spicy captions can be chosen on the page or in the plan', () => {
    const row = '| Video 1 0:00-0:05 | hi |'
    assert.equal(parsePlan(row, videos, { captions: 'spicy' }).plan.captionStyle, 'spicy')
    assert.equal(parsePlan('captions: spicy\n' + row, videos).plan.captionStyle, 'spicy')
    assert.equal(parsePlan(row, videos).plan.captionStyle, 'spicy', "the owner's style is the default (STYLE.md)")
    assert.equal(parsePlan('captions: on\n' + row, videos).plan.captionStyle, 'classic')
    assert.equal(parsePlan('captions: off\n' + row, videos).plan.captions, false)
  })
  test('a 4th column is the part\'s own on-screen caption; key words captions can be chosen', () => {
    const r = parsePlan('captions: keywords\n| Hook | Video 1 0:00-0:05 | I never touch it | NO KEYBOARD |\n| Two | Video 1 0:05-0:09 | Just talking |', videos).plan
    assert.equal(r.captionStyle, 'keywords')
    assert.deepEqual(r.parts.map((p) => [p.text, p.caption]), [['I never touch it', 'NO KEYBOARD'], ['Just talking', '']])
  })
  test('zoom and music can be set on the page or in the plan, only to real values', () => {
    const row = '| Video 1 0:00-0:05 | hi |'
    const d = parsePlan(row, videos).plan
    assert.deepEqual([d.zoom, d.music], ['slow', 'chill'], "the owner's style is the default (STYLE.md)")
    const off = parsePlan('zoom: off\nmusic: off\n' + row, videos).plan
    assert.deepEqual([off.zoom, off.music], ['off', 'off'])
    const p = parsePlan('zoom: punch\nmusic: chill\n' + row, videos).plan
    assert.deepEqual([p.zoom, p.music], ['punch', 'chill'])
    assert.deepEqual([parsePlan(row, videos, { zoom: 'slow', music: 'upbeat' }).plan.zoom, parsePlan(row, videos, { zoom: 'slow', music: 'upbeat' }).plan.music], ['slow', 'upbeat'])
    assert.match(parsePlan('zoom: wild\n' + row, videos).errors[0], /zoom must be/)
    assert.match(parsePlan('music: metal\n' + row, videos).errors[0], /music must be/)
  })
  test('a part can ask for an explainer animation: fixed names only, at most three, with aliases', () => {
    const row = (src) => `| Video 1 0:00-0:05 + ${src} | hi |`
    assert.deepEqual(parsePlan(row('Anim dashcam'), videos).plan.parts[0].anims, ['dashcam'])
    assert.deepEqual(parsePlan(row('Anim record + animation Update + anim dashcam'), videos).plan.parts[0].anims, ['rec', 'pull', 'dashcam'])
    assert.deepEqual(parsePlan('| Video 1 0:00-0:05 | hi |', videos).plan.parts[0].anims, [])
    assert.match(parsePlan(row('Anim wobble'), videos).errors[0], /do not know the animation "wobble"/)
    assert.match(parsePlan(row('Anim rec + Anim save + Anim upload + Anim delete'), videos).errors[0], /at most 3/)
    assert.deepEqual(parsePlan(row('Anim rec + Anim rec'), videos).plan.parts[0].anims, ['rec'], 'the same animation twice counts once')
  })
  test('captions: capcut leaves the captions and the highlighted banner to CapCut, steps and animations stay; banner and calm can be switched', () => {
    const row = '| Hook | Video 1 0:00-0:05 + Anim dashcam | hi there | NO KEYBOARD |'
    const c = parsePlan('captions: capcut\n' + row, videos).plan
    assert.deepEqual([c.captions, c.banner, c.badges, c.captionStyle, c.parts[0].anims], [false, false, true, 'capcut', ['dashcam']])
    const d = parsePlan(row, videos).plan
    assert.deepEqual([d.captions, d.banner, d.calm, d.captionStyle], [true, true, true, 'spicy'], "the owner's style is the default")
    const e = parsePlan('banner: off\ncalm: off\n' + row, videos).plan
    assert.deepEqual([e.captions, e.banner, e.calm], [true, false, false])
    assert.equal(parsePlan('highlights: off\n' + row, videos).plan.banner, false)
    assert.match(parsePlan('banner: maybe\n' + row, videos).errors[0], /banner must be/)
    assert.equal(parsePlan(row, videos, { captions: 'capcut' }).plan.captionStyle, 'capcut', 'the page can choose it too')
  })
  test('a part can pick its own caption style with + Caps, also when captions are off; off keeps the banner', () => {
    const row = '| Hook | Video 1 0:00-0:05 + Caps spicy | hi there | LOUD |'
    const r = parsePlan('captions: off\n' + row, videos).plan
    assert.deepEqual([r.captions, r.banner, r.parts[0].caps], [false, true, 'spicy'])
    assert.equal(parsePlan('| Video 1 0:00-0:05 + Caps on | hi |', videos).plan.parts[0].caps, 'classic')
    assert.equal(parsePlan('| Video 1 0:00-0:05 | hi |', videos).plan.parts[0].caps, '')
  })
  test('+ Gameplay keeps the clip at normal speed with its own sound, and needs no voice-over line', () => {
    const r = parsePlan('| Play | Video 1 0:30-0:35 + Gameplay | | LOOK |\n| Talk | Video 1 0:00-0:05 | hello there |', videos).plan
    assert.deepEqual(r.parts.map((p) => [p.play, p.text]), [[true, ''], [false, 'hello there']])
    assert.match(parsePlan('| Talk | Video 1 0:00-0:05 | |', videos).errors[0], /no voice-over line/)
  })
  test('an ambiguous file name is not guessed', () => {
    const vs = [{ id: 'a'.repeat(12), name: 'clip.mp4', path: '/a' }, { id: 'b'.repeat(12), name: 'clip.mov', path: '/b' }]
    assert.match(parsePlan('| clip 0:00-0:05 | hi |', vs).errors[0], /more than one video/)
    assert.equal(parsePlan('| clip.mov 0:00-0:05 | hi |', vs).plan.parts[0].ranges[0].file, '/b')
  })
  test('limits: at most 30 parts; hostile text cannot smuggle anything in', () => {
    const many = Array.from({ length: 31 }, (_, i) => `| Video 1 0:00-0:0${(i % 9) + 1} | line ${i} |`).join('\n')
    assert.match(parsePlan(many, videos).errors.join(' '), /31 parts/)
    const r = parsePlan('| Video 1 0:00-0:05 | hi\u0000 there\u0007 ../../etc/passwd `rm -rf` |', videos)
    assert.equal(r.plan.parts[0].text, 'hi there ../../etc/passwd `rm -rf', 'control characters are removed; the text is only ever spoken, never run')
    assert.deepEqual(r.plan.parts[0].ranges.map((x) => x.file), ['/raw/87188.mp4'], 'only files of this project can be named')
    assert.equal(parsePlan('| /etc/passwd 0:00-0:05 | hi |', videos).plan, null)
    assert.equal(parsePlan('| ../../../etc/passwd.mp4 0:00-0:05 | hi |', videos).plan, null)
  })
  test('voices: only the fixed list; slug makes a safe file name', () => {
    assert.ok(VOICES.includes('am_michael') && VOICES.every((v) => /^[ab]m_[a-z]+$/.test(v)))
    assert.equal(slug('Phantom Blade: reel?!'), 'Phantom Blade reel')
    assert.equal(slug('../../x'), 'x')
    assert.equal(slug('മലയ'), 'reel')
    assert.equal(slug(''), 'reel')
    assert.ok(slug('x'.repeat(200)).length <= 50)
  })
})

// ---------------------------------------------------------------- over http
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports } from '../src/exports.mjs'
import { createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'
import { reportKey } from '../src/brief.mjs'

describe('plan and voice routes', () => {
  let server, port, key, base, uploads, p1, exportsDir
  before(async () => {
    base = mkdtempSync(join(tmpdir(), 'pl-'))
    writeFileSync(join(base, 'vibe.py'), '')
    const fake = join(base, 'fake.mjs')
    writeFileSync(fake, 'console.log("# Fake\\n" + JSON.stringify(process.argv.slice(2)))\n')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    uploads = createUploads({ dir: join(base, 'raw') })
    const projects = createProjects({ file: join(base, 'raw', 'projects.json') })
    p1 = projects.create('Phantom: Reel!', 'vertical').project
    exportsDir = join(base, 'exports')
    mkdirSync(exportsDir)
    for (const n of ['Part 1.mp4', 'Part 2.mp4']) {
      writeFileSync(join(base, n), Buffer.alloc(2000, 3))
      await uploads.addFromLaptop(join(base, n), n, p1.id, '')
    }
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, uploads, projects, exports: createExports({ dir: exportsDir }), uploadsDir: join(base, 'raw'), vibe: createVibe({ dir: base, command: [process.execPath, fake] }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const api = (path, b = {}, k = key) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(b) })
  const json = async (path, b) => (await api(path, b)).json()
  async function done(id) {
    for (let i = 0; i < 100; i++) {
      const j = await json('/api/job', { id })
      if (j.status !== 'running') return j
      await new Promise((r) => setTimeout(r, 30))
    }
    throw new Error('never finished')
  }

  test('every route needs a paired phone', async () => {
    for (const p of ['/api/voices', '/api/voice-test', '/api/plan/render']) assert.equal((await api(p, {}, '')).status, 401, p)
  })
  test('the voice list is the fixed list with plain descriptions', async () => {
    const { voices } = await json('/api/voices')
    assert.deepEqual(voices.map((v) => v.id), [OWN_VOICE, ...VOICES])
    assert.ok(voices.slice(1).every((v) => /male/.test(v.label)))
  })
  test('a voice test runs the tool with only known voices', async () => {
    const r = await json('/api/voice-test', { voices: ['am_michael', 'bm_george', '../../x', 'robot'] })
    const j = await done(r.id)
    assert.deepEqual(JSON.parse(j.report.split('\n')[1]), ['voice-test', '--voices', 'am_michael,bm_george'])
    const all = await done((await json('/api/voice-test', {})).id)
    assert.deepEqual(JSON.parse(all.report.split('\n')[1]), ['voice-test'])
  })
  test('a long pasted plan (over 4 KB, like a 5-minute video) is accepted', async () => {
    const line = '| Part | Video 2 0:05-0:15 | ' + 'Words go here. '.repeat(20) + '|\n'
    const text = line.repeat(20)
    assert.ok(text.length > 5000)
    const r = await json('/api/plan/render', { project: p1.id, text })
    assert.equal(r.parts, 20)
    await done(r.id)
  })
  test('with your own voice, the captions come from the video\'s saved transcript (and it must exist)', async () => {
    const text = 'voice: original\n| Own | Video 1 0:02-0:10 | |'
    const no = await api('/api/plan/render', { project: p1.id, text })
    assert.equal(no.status, 400)
    assert.match((await no.json()).error, /no transcript yet/)
    const first = uploads.list(p1.id).filter((u) => u.status === 'done').map((u) => ({ n: u.name, path: uploads.pathOf(u.id) })).sort((a, b) => a.n.localeCompare(b.n))[0]
    const dir = join(base, 'out', reportKey(first.path))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'report.md'), '# r')
    writeFileSync(join(dir, 'transcript.json'), JSON.stringify({ segments: [{ start: 0, end: 1, text: 'before' }, { start: 3, end: 5, text: 'inside' }, { start: 20, end: 25, text: 'after' }] }))
    const r = await json('/api/plan/render', { project: p1.id, text })
    const args = JSON.parse((await done(r.id)).report.split('\n')[1])
    const plan = JSON.parse(readFileSync(args[2], 'utf8'))
    assert.equal(plan.voice, 'original')
    assert.deepEqual(plan.parts[0].ranges[0].segments.map((x) => x.text), ['inside'])
  })
  test('the shape picked on the page is used (and the project\'s shape when none or a wrong one is sent)', async () => {
    const shapeOf = async (extra) => {
      const r = await json('/api/plan/render', { project: p1.id, text: '| Video 1 0:00-0:05 | hi |', ...extra })
      const args = JSON.parse((await done(r.id)).report.split('\n')[1])
      return JSON.parse(readFileSync(args[2], 'utf8')).shape
    }
    assert.equal(await shapeOf({ shape: 'horizontal' }), 'horizontal')
    assert.equal(await shapeOf({ shape: 'square' }), 'square')
    assert.equal(await shapeOf({}), 'vertical')
    assert.equal(await shapeOf({ shape: '../x' }), 'vertical')
  })
  test('rendering: the table is read, a plan file is written with the project\'s real files, and the tool is started with safe arguments', async () => {
    const text = '| Hook | Video 2 0:05-0:15 | "Never touch the keyboard." |\n| Next | Part 1 0:00-0:10 + 0:20-0:30 | Everything starts by itself. |'
    const r = await json('/api/plan/render', { project: p1.id, text, voice: 'bm_george', speed: 1.1, sound: 'quiet' })
    assert.equal(r.parts, 2)
    const j = await done(r.id)
    const args = JSON.parse(j.report.split('\n')[1])
    assert.deepEqual([args[0], args[1], args[3], args[4]], ['render', '--plan', '--name', 'Phantom Reel-reel'])
    assert.ok(args[2].includes('plans') && args[2].endsWith('.json'))
    const plan = JSON.parse(readFileSync(args[2], 'utf8'))
    assert.deepEqual([plan.voice, plan.speed, plan.sound, plan.reframe, plan.shape, plan.name], ['bm_george', 1.1, 'quiet', 'fit', 'vertical', 'Phantom: Reel!'])
    assert.deepEqual([plan.captions, plan.badges, plan.title], [true, true, ''])
    assert.equal(plan.parts[0].ranges[0].file, uploads.pathOf(uploads.list(p1.id).find((u) => u.name === 'Part 2.mp4').id))
    assert.deepEqual(plan.parts[1].ranges.map((x) => [x.name, x.start, x.end]), [['Part 1.mp4', 0, 10], ['Part 1.mp4', 20, 30]])
  })
  test('mistakes come back as a clear message and nothing starts', async () => {
    for (const [body, re] of [
      [{ project: p1.id, text: '| Video 7 0:00-0:05 | hi |' }, /no Video 7/],
      [{ project: p1.id, text: 'nothing useful' }, /could not find any parts/],
      [{ project: p1.id, text: '| Video 1 0:09-0:05 | hi |' }, /ends before it starts/],
      [{ project: 'deadbeef', text: '| Video 1 0:00-0:05 | hi |' }, /Open a project/],
      [{ text: '| Video 1 0:00-0:05 | hi |' }, /Open a project/],
    ]) {
      const res = await api('/api/plan/render', body)
      assert.equal(res.status, 400)
      assert.match((await res.json()).error, re)
    }
    assert.equal((await api('/api/plan/render', { project: p1.id, text: '| Video 1 0:00-0:05 | hi |', voice: 'robot' })).status, 200, 'an unknown voice from the page falls back to the default')
  })
  test('an empty project cannot be rendered', async () => {
    const empty = createProjects({ file: join(base, 'raw', 'projects.json') }).create('Empty', 'square').project
    const res = await api('/api/plan/render', { project: empty.id, text: '| Video 1 0:00-0:05 | hi |' })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /no videos/)
  })
  test('audio files in exports can be listed and played (voice test results)', async () => {
    writeFileSync(join(exportsDir, 'voice-test-am_michael.wav'), Buffer.alloc(5000, 1))
    const { files } = await json('/api/exports/list')
    assert.ok(files.some((f) => f.name === 'voice-test-am_michael.wav'))
    const r = await fetch(`http://127.0.0.1:${port}/export/voice-test-am_michael.wav?k=${key}`)
    assert.equal(r.headers.get('content-type'), 'audio/wav')
    assert.equal(Buffer.from(await r.arrayBuffer()).length, 5000)
  })
})
