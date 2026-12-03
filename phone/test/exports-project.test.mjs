import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports } from '../src/exports.mjs'
import { createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

describe('every project has its own exports', () => {
  let server, port, key, a, b, ex
  before(async () => {
    const base = mkdtempSync(join(tmpdir(), 'exp-'))
    writeFileSync(join(base, 'vibe.py'), '')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    const uploads = createUploads({ dir: join(base, 'raw') })
    const projects = createProjects({ file: join(base, 'raw', 'projects.json') })
    a = projects.create('Alpha', 'vertical').project
    b = projects.create('Beta', 'vertical').project
    mkdirSync(join(base, 'x'))
    ex = createExports({ dir: join(base, 'x') })
    for (const n of ['Alpha-reel.mp4', 'Alpha-reel (2).mp4', 'Beta-reel.mp4', 'Old name-reel.mp4', 'voice-test.wav']) writeFileSync(join(base, 'x', n), 'data')
    ex.claim('Old name-reel', a.id) // Alpha used to be called "Old name"
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, uploads, projects, exports: ex, uploadsDir: join(base, 'raw'), vibe: createVibe({ dir: base, command: [process.execPath, '-e', ''] }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const list = async (body) => (await (await fetch(`http://127.0.0.1:${port}/api/exports/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) })).json()).files.map((f) => f.name).sort()

  test('a project sees only its own renders, also after a rename', async () => {
    assert.deepEqual(await list({ project: a.id }), ['Alpha-reel (2).mp4', 'Alpha-reel.mp4', 'Old name-reel.mp4'])
    assert.deepEqual(await list({ project: b.id }), ['Beta-reel.mp4'])
    assert.deepEqual(await list({ project: 'nope' }), [])
  })
  test('the progress page can ask which video is being made: nothing yet means null, and it needs the key', async () => {
    const ask = (k) => fetch(`http://127.0.0.1:${port}/api/job/current`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: '{}' })
    assert.equal((await ask('')).status, 401)
    assert.deepEqual(await (await ask(key)).json(), { job: null })
    const page = await fetch(`http://127.0.0.1:${port}/progress.html`)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Video progress/)
  })
  test('the Graphics tab only lists files that are no project render', async () => {
    assert.deepEqual(await list({ scope: 'graphics' }), ['voice-test.wav'])
    assert.equal((await list({})).length, 5, 'without a project or scope: everything (as before)')
  })
})
