import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports } from '../src/exports.mjs'
import { downloadShot, shotLinks } from '../src/fetchshot.mjs'
import { createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createShots } from '../src/shots.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)])
const GOOD = 'https://raw.githubusercontent.com/Aswinksanthosh/RemotePc/main/docs/img/phone-home.png'

describe('picture links in a plan', () => {
  test('only raw.githubusercontent.com over https is allowed, and the links are found after "Shot"', () => {
    const t = `| A | Video 1 0:00-0:05 + Shot ${GOOD} + Shot https://evil.example/x.png | hi |\\n| B | Video 1 0:00-0:05 + Shot 2 | hi |`
    const l = shotLinks(t)
    assert.deepEqual(l.ok, [GOOD])
    assert.equal(l.all.length, 2)
    assert.deepEqual(shotLinks('| Video 1 0:00-0:05 + Shot 3 tap 10,20 | hi |').all, [])
  })
  test('the download refuses other hosts, redirects and bad answers, and returns the bytes of a good one', async () => {
    await assert.rejects(() => downloadShot('https://example.com/a.png'), /raw\.githubusercontent\.com/)
    await assert.rejects(() => downloadShot('https://raw.githubusercontent.com/a/b/../../etc/passwd'), /raw\.githubusercontent\.com/)
    await assert.rejects(() => downloadShot(GOOD, async () => ({ ok: false, status: 404, headers: new Map() })), /answered 404/)
    await assert.rejects(() => downloadShot(GOOD, async () => { throw new Error('boom') }), /could not download/)
    let seen
    const buf = await downloadShot(GOOD, async (u, o) => { seen = o; return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => PNG } })
    assert.deepEqual(buf, PNG)
    assert.equal(seen.redirect, 'error', 'no redirects to other addresses')
  })
})

describe('the plan route downloads the pictures once and rewrites the links to Shot numbers', () => {
  let server, port, key, p1, shots, calls
  before(async () => {
    const base = mkdtempSync(join(tmpdir(), 'fs-'))
    writeFileSync(join(base, 'vibe.py'), '')
    const fake = join(base, 'fake.mjs')
    writeFileSync(fake, 'console.log("# Fake\\n" + JSON.stringify(process.argv.slice(2)))\n')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    const uploads = createUploads({ dir: join(base, 'raw') })
    const projects = createProjects({ file: join(base, 'raw', 'projects.json') })
    p1 = projects.create('Demo', 'horizontal').project
    writeFileSync(join(base, 'a.mp4'), Buffer.alloc(2000, 3))
    await uploads.addFromLaptop(join(base, 'a.mp4'), 'a.mp4', p1.id, '')
    shots = createShots({ dir: join(base, 'raw', 'shots') })
    calls = []
    const fetchPic = async (u) => { calls.push(u); return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => PNG } }
    server = createApp({ fetchPic, config: normalizeConfig({ allow: ['loopback'] }), auth, uploads, projects, shots, exports: createExports({ dir: join(base, 'x') }), uploadsDir: join(base, 'raw'), vibe: createVibe({ dir: base, command: [process.execPath, fake] }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const render = (text) => fetch(`http://127.0.0.1:${port}/api/plan/render`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ project: p1.id, shape: 'horizontal', text }) })

  test('a link becomes a normal screenshot; the same link is not downloaded twice', async () => {
    const r1 = await render(`| Video 1 0:00-0:05 + Shot ${GOOD} | hello there |`)
    assert.equal(r1.status, 200, JSON.stringify(await r1.clone().json()))
    assert.equal(shots.list(p1.id).length, 1)
    assert.equal(shots.list(p1.id)[0].name, 'phone-home')
    const r2 = await render(`| Video 1 0:00-0:05 + Shot ${GOOD} | hello again |`)
    assert.doesNotMatch(JSON.stringify(await r2.json()), /raw\.githubusercontent|download/, 'only maybe busy with the first video, never a link problem')
    assert.equal(calls.length, 1, 'downloaded once')
    assert.equal(shots.list(p1.id).length, 1)
  })
  test('other addresses are refused before anything is downloaded', async () => {
    const before = calls.length
    const r = await render('| Video 1 0:00-0:05 + Shot https://example.com/a.png | hi there |')
    assert.equal(r.status, 400)
    assert.match((await r.json()).error, /raw\.githubusercontent\.com/)
    assert.equal(calls.length, before)
  })
})
