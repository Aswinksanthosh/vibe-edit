import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { buildBrief, cleanReport, reportIdFromText, reportKey } from '../src/brief.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createLibrary } from '../src/library.mjs'
import { createProjects } from '../src/projects.mjs'
import { MAX_ATTEMPTS, createQueue } from '../src/queue.mjs'
import { createApp } from '../src/server.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..')
const tmp = () => mkdtempSync(join(tmpdir(), 'br-'))
const REPORT = (title, extra = '') => `# ${title}\nSource: ${title} | C:\\Users\\me\\raw\\abc.mp4\nVideo: 1080x1920 vertical, 24.0s, 30 fps, audio: yes\nPace: 12 cuts, 30 cuts/min\nNotes (rule of thumb, you judge): nothing unusual\n\nTranscript:\n[0:00] hello ${title}\nFiles: C:\\Users\\me\\out\\${extra || '2ab4c460'}\n`

describe('project text', () => {
  test('cleaning removes local paths but keeps the content', () => {
    const c = cleanReport(REPORT('Clip'))
    assert.ok(!/Source:|Files:|Frames:|C:\\/.test(c), c)
    assert.match(c, /Pace: 12 cuts/)
    assert.match(c, /\[0:00\] hello Clip/)
  })
  test('a Source line is dropped only when it names a file on this laptop; a video link is kept', () => {
    assert.ok(!/Source:/.test(cleanReport('# T\nSource:  | /home/me/raw/x.mp4\nPace: 1')))
    assert.ok(!/Source:/.test(cleanReport('# T\nSource: x | C:\\Users\\me\\raw\\x.mp4\nPace: 1')))
    assert.ok(!/Source:/.test(cleanReport('# T\nSource: \nPace: 1')))
    assert.match(cleanReport('# T\nSource: KABALI YT | Instagram | 2026-11-04 | https://www.instagram.com/reel/x/\nPace: 1'), /Source: KABALI YT \| Instagram/)
  })
  test('one text for the whole project: header, goal, instructions, videos in natural order, not-analysed marked', () => {
    const b = buildBrief({ projectName: 'Phantom reel', formatText: '9:16 vertical', goal: '  A 30 second hype\n reel  ', videos: [
      { name: 'Part 10.mp4', text: REPORT('ten') }, { name: 'Part 2.mp4', text: REPORT('two') }, { name: 'Part 1.mp4', text: null },
    ] })
    assert.match(b.text, /^# Video project: Phantom reel \(9:16 vertical\)\n3 videos, 2 analysed\.\nGoal: A 30 second hype reel\n/)
    assert.match(b.text, /best structure\/template/)
    assert.deepEqual([...b.text.matchAll(/^## Video \d+: (.+)$/gm)].map((m) => m[1]), ['Part 1.mp4', 'Part 2.mp4', 'Part 10.mp4'])
    assert.match(b.text, /## Video 1: Part 1\.mp4\n\(not analysed yet\)/)
    assert.deepEqual([b.included, b.missing], [2, 1])
    assert.equal(b.tokens, Math.ceil(b.text.length / 4))
    assert.ok(!/C:\\|Source:|Files:/.test(b.text))
  })
  test('without a goal it tells Claude to ask; a huge project is cut with a note', () => {
    assert.match(buildBrief({ projectName: 'P', videos: [{ name: 'a.mp4', text: 'x' }] }).text, /Goal: \(not said yet: ask me/)
    assert.match(buildBrief({ projectName: 'P', videos: [{ name: 'a.mp4', text: 'x'.repeat(200_000) }] }).text, /Copy fewer videos at a time/)
    assert.match(buildBrief({ projectName: 'P', videos: [{ name: 'a.mp4', text: 'x' }] }).text, /1 video, 1 analysed/)
  })
  test('the report id is the last part of the report\'s "Files:" folder', () => {
    assert.equal(reportIdFromText(REPORT('x', 'deadbeef')), 'deadbeef')
    assert.equal(reportIdFromText('Files: /home/me/vibe-edit/out/0123abcd\n'), '0123abcd')
    assert.equal(reportIdFromText('no files line'), '')
    assert.equal(reportIdFromText('Files: out/notanid'), '')
  })
})

describe('finding the report of a video (cross-checked with the real analyzer)', () => {
  const haveTools = () => spawnSync('python3', ['--version']).status === 0 && spawnSync('ffmpeg', ['-version']).status === 0
  test('reportKey gives the same id as vibe.py for the same file', { skip: !haveTools() && 'needs python3 and ffmpeg' }, () => {
    const d = tmp()
    const clip = join(d, 'sample.mp4')
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=1:r=10', '-f', 'lavfi', '-i', 'sine=f=440:d=1', '-shortest', '-pix_fmt', 'yuv420p', clip])
    const out = execFileSync('python3', [join(repo, 'vibe.py'), 'analyze', clip, '--no-transcript', '--force'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const fromReport = reportIdFromText(out)
    assert.match(fromReport, /^[0-9a-f]{8}$/)
    try {
      assert.equal(reportKey(clip), fromReport, 'the Node and Python ways of naming a report agree')
    } finally {
      rmSync(join(repo, 'out', fromReport), { recursive: true, force: true })
    }
  })
})

describe('the queue remembers each video\'s report', () => {
  test('after a successful analysis the video is linked to its report id', async () => {
    const set = []
    const uploads = { pathOf: () => '/raw/a.mp4', titleOf: () => 'a', list: () => [{ id: '000000000000', name: 'a.mp4' }], setReport: (id, r) => set.push([id, r]) }
    const vibe = { startFile: () => ({ id: 'j' }), job: () => ({ status: 'done', report: REPORT('a', 'cafe0123') }), stop: () => true }
    const q = createQueue({ vibe, uploads, statePath: join(tmp(), 'q.json'), retryDelayMs: 1 })
    q.add(['000000000000'], 'en')
    for (let i = 0; i < 200 && q.state().active; i++) await new Promise((r) => setTimeout(r, 5))
    assert.deepEqual(set, [['000000000000', 'cafe0123']])
    assert.ok(MAX_ATTEMPTS === 3)
  })
})

describe('project text over http', () => {
  let server, port, key, base, projectsDir, p1, uploads
  before(async () => {
    base = tmp()
    projectsDir = join(base, 'Projects')
    writeFileSync(join(base, 'vibe.py'), '')
    mkdirSync(join(base, 'out'), { recursive: true })
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    uploads = createUploads({ dir: join(base, 'raw') })
    const projects = createProjects({ file: join(base, 'raw', 'projects.json') })
    p1 = projects.create('Reel', 'vertical').project
    const library = createLibrary({ base: projectsDir })
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, uploads, projects, library, vibe: createVibe({ dir: base, command: [process.execPath, '-e', '0'] }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const api = (path, b = {}, k = key) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(b) })
  const json = async (path, b) => (await api(path, b)).json()
  const addVideo = async (name, project) => {
    mkdirSync(join(projectsDir, 'Reel'), { recursive: true })
    writeFileSync(join(projectsDir, 'Reel', name), Buffer.alloc(2000, name.length))
    const f = createLibrary({ base: projectsDir }).list('Reel').find((x) => x.name === name)
    const r = await uploads.addFromLaptop(createLibrary({ base: projectsDir }).pathOf('Reel', f.id).path, name, project, f.id)
    return r.id
  }
  const writeReport = (rid, text) => {
    mkdirSync(join(base, 'out', rid), { recursive: true })
    writeFileSync(join(base, 'out', rid, 'report.md'), text)
  }

  test('needs a paired phone; a project that does not exist or is empty is refused', async () => {
    assert.equal((await api('/api/projects/brief', {}, '')).status, 401)
    assert.equal((await api('/api/upload/report', {}, '')).status, 401)
    assert.equal((await api('/api/projects/brief', { project: 'deadbeef' })).status, 400)
    const empty = await api('/api/projects/brief', { project: p1.id })
    assert.equal(empty.status, 400)
    assert.match((await empty.json()).error, /no videos/)
  })
  test('copies the reports of the project, marks the not-analysed ones, and leaks no paths', async () => {
    const a = await addVideo('Part 1.mp4', p1.id)
    const b = await addVideo('Part 2.mp4', p1.id)
    await addVideo('Part 3.mp4', p1.id)
    uploads.setReport(a, 'aaaa1111') // remembered when it was analysed
    writeReport('aaaa1111', REPORT('One'))
    writeReport(reportKey(uploads.pathOf(b)), REPORT('Two')) // an older video: found by the id its file would have
    const r = await json('/api/projects/brief', { project: p1.id, goal: 'hype reel' })
    assert.deepEqual([r.included, r.missing], [2, 1])
    assert.match(r.text, /^# Video project: Reel \(9:16 vertical\)\n3 videos, 2 analysed\.\nGoal: hype reel/)
    assert.match(r.text, /## Video 1: Part 1\.mp4\n# One/)
    assert.match(r.text, /## Video 2: Part 2\.mp4\n# Two/)
    assert.match(r.text, /## Video 3: Part 3\.mp4\n\(not analysed yet\)/)
    assert.ok(!/Source:|Files:|C:\\|\/tmp\//.test(r.text), 'no local paths')
    assert.ok(r.tokens > 50)
  })
  test('the list says which videos are analysed, and one video\'s report can be fetched', async () => {
    const files = (await json('/api/upload/list', { project: p1.id })).files
    assert.deepEqual(files.map((f) => [f.name, f.analyzed]).sort(), [['Part 1.mp4', true], ['Part 2.mp4', true], ['Part 3.mp4', false]])
    const one = files.find((f) => f.name === 'Part 1.mp4')
    const rep = (await json('/api/upload/report', { id: one.id })).report
    assert.match(rep, /hello One/)
    assert.ok(!/Source:|Files:|C:\\/.test(rep), 'the single-video report has no local paths either')
    const none = files.find((f) => f.name === 'Part 3.mp4')
    assert.equal((await api('/api/upload/report', { id: none.id })).status, 404)
    for (const id of ['../x', '', 'zzzzzzzzzzzz']) assert.equal((await api('/api/upload/report', { id })).status, 404, id)
  })
  test('Unsorted videos can be copied too', async () => {
    const id = await addVideo('Loose.mp4', '')
    writeReport(reportKey(uploads.pathOf(id)), REPORT('Loose'))
    const r = await json('/api/projects/brief', { project: '' })
    assert.match(r.text, /^# Video project: Unsorted videos\n1 video, 1 analysed\./)
  })
})
