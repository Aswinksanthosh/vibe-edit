import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createApp } from '../src/server.mjs'
import { EXTS, cleanName, createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'up-'))
const bytes = (n, fill = 7) => Buffer.alloc(n, fill)

describe('names', () => {
  test('only the extension decides, and the stem is made safe for display', () => {
    assert.deepEqual(cleanName('My Reel (1).MP4'), { stem: 'My Reel (1)', ext: '.mp4' })
    assert.deepEqual(cleanName('C:\\Users\\me\\..\\evil<>:"|?*.mov'), { stem: 'evil', ext: '.mov' })
    assert.deepEqual(cleanName('../../etc/passwd'), { stem: 'passwd', ext: '' })
    assert.equal(cleanName('').stem, 'video')
    assert.equal(cleanName('x'.repeat(300) + '.mp4').stem.length, 80)
    assert.equal(cleanName('\u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02.mp4').stem, '\u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02', 'Malayalam names are kept')
  })
})

describe('uploads storage', () => {
  test('a file arrives in pieces and becomes a finished video with a random name', async () => {
    const dir = tmp()
    const u = createUploads({ dir, chunk: 4 })
    const s = u.start('Trip.mp4', 10)
    assert.match(s.id, /^[0-9a-f]{12}$/)
    assert.equal((await u.put(s.id, 0, bytes(4))).received, 4)
    assert.equal((await u.put(s.id, 4, bytes(4))).done, false)
    const last = await u.put(s.id, 8, bytes(2))
    assert.equal(last.done, true)
    assert.ok(u.pathOf(s.id).endsWith(`${s.id}.mp4`), 'stored under the random id, not the phone name')
    assert.equal(readFileSync(u.pathOf(s.id)).length, 10)
    assert.deepEqual(readdirSync(dir).filter((f) => f.includes('Trip')), [])
    assert.equal(u.titleOf(s.id), 'Trip')
    assert.equal((await u.put(s.id, 10, bytes(1))).status, 404, 'finished uploads accept nothing more')
  })
  test('pieces must arrive at the exact offset; a wrong one is refused and tells the right one', async () => {
    const u = createUploads({ dir: tmp() })
    const s = u.start('a.mp4', 100)
    await u.put(s.id, 0, bytes(10))
    const r = await u.put(s.id, 5, bytes(10))
    assert.equal(r.status, 409)
    assert.equal(r.received, 10)
    assert.equal((await u.put(s.id, 50, bytes(10))).status, 409)
  })
  test('too much data, empty pieces, huge pieces and unknown ids are refused', async () => {
    const u = createUploads({ dir: tmp() })
    const s = u.start('a.mp4', 10)
    assert.equal((await u.put(s.id, 0, bytes(11))).status, 413)
    assert.equal((await u.put(s.id, 0, Buffer.alloc(0))).status, 400)
    assert.equal((await u.put(s.id, 0, bytes(17 * 1024 * 1024))).status, 400)
    for (const id of ['../etc', 'zzzzzzzzzzzz', '', 'abc', 'AAAAAAAAAAAA']) assert.equal((await u.put(id, 0, bytes(1))).status, 404, id)
    assert.equal(u.status('nope'), null)
    assert.equal(u.pathOf('nope'), null)
  })
  test('resuming: the same name and size returns the same upload and where it stopped', async () => {
    const u = createUploads({ dir: tmp() })
    const a = u.start('Big.mp4', 1000)
    await u.put(a.id, 0, bytes(300))
    const b = u.start('Big.mp4', 1000)
    assert.equal(b.id, a.id)
    assert.equal(b.received, 300)
    assert.equal(b.resumed, true)
    assert.notEqual(u.start('Big.mp4', 1001).id, a.id, 'a different size is a different file')
  })
  test('only video types, sane sizes, the size limit, free space, and a cap on unfinished uploads', () => {
    const u = createUploads({ dir: tmp(), maxBytes: 1000, freeBytes: () => 5000 })
    for (const bad of ['a.exe', 'a.mp4.exe', 'a', 'a.txt', 'a.php', 'a.html']) assert.ok(u.start(bad, 10).error, bad)
    for (const ext of EXTS) assert.ok(!createUploads({ dir: tmp() }).start(`ok${ext}`, 10).error, ext)
    for (const size of [0, -5, 'x', 1.5, NaN, null]) assert.ok(u.start('a.mp4', size).error, String(size))
    assert.match(u.start('big.mp4', 1001).error, /bigger than the limit/)
    assert.match(createUploads({ dir: tmp(), freeBytes: () => 100 }).start('a.mp4', 1000).error, /free space/)
    const many = createUploads({ dir: tmp() })
    for (let i = 0; i < 5; i++) assert.ok(many.start(`f${i}.mp4`, 10).id)
    assert.match(many.start('f6.mp4', 10).error, /Too many/)
  })
  test('delete removes the video and its records; unfinished ones nobody continued are cleaned up after a week', async () => {
    const dir = tmp()
    let t = 1_000_000
    const u = createUploads({ dir, now: () => t, chunk: 4 })
    const done = u.start('a.mp4', 4)
    await u.put(done.id, 0, bytes(4))
    const part = u.start('b.mp4', 8)
    await u.put(part.id, 0, bytes(4))
    assert.equal(u.list().length, 2)
    assert.equal(u.remove(done.id), true)
    assert.equal(existsSync(join(dir, `${done.id}.mp4`)), false)
    assert.equal(u.remove(done.id), false)
    assert.equal(u.remove('../x'), false)
    t += 6 * 24 * 3_600_000
    u.cleanup()
    assert.equal(u.list().length, 1)
    t += 2 * 24 * 3_600_000
    u.cleanup()
    assert.equal(u.list().length, 0)
    assert.deepEqual(readdirSync(dir), [])
  })
  test('a piece that arrives while another is still being written is refused, not interleaved', async () => {
    const u = createUploads({ dir: tmp() })
    const s = u.start('a.mp4', 100)
    const [a, b] = await Promise.all([u.put(s.id, 0, bytes(10)), u.put(s.id, 0, bytes(10))])
    assert.deepEqual([a.status, b.status].sort(), [200, 409])
    assert.equal(u.status(s.id).received, 10)
  })
})

describe('upload api', () => {
  let server, port, key, base, vibeCalls
  before(async () => {
    base = tmp()
    writeFileSync(join(base, 'vibe.py'), '')
    const fake = join(base, 'fake.mjs')
    writeFileSync(fake, 'console.log("# Fake\\n" + JSON.stringify(process.argv.slice(2)))\n')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    const uploads = createUploads({ dir: join(base, 'raw'), chunk: 5, maxBytes: 1000 })
    const vibe = createVibe({ dir: base, command: [process.execPath, fake] })
    vibeCalls = vibe
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, vibe, uploads })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const api = (path, body, k = key) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(body ?? {}) })
  const piece = (id, offset, buf, k = key) => fetch(`http://127.0.0.1:${port}/upload/piece?id=${id}&offset=${offset}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: buf })

  test('every upload route needs a paired phone', async () => {
    for (const p of ['/api/upload/start', '/api/upload/status', '/api/upload/list', '/api/upload/delete', '/api/analyze-file']) assert.equal((await api(p, {}, '')).status, 401, p)
    assert.equal((await piece('aaaaaaaaaaaa', 0, bytes(5), '')).status, 401)
    assert.equal((await piece('aaaaaaaaaaaa', 0, bytes(5), 'x'.repeat(30))).status, 401)
  })
  test('upload in pieces over HTTP, resume after a break, then analyse the file with a safe title', async () => {
    const { id, chunk } = await (await api('/api/upload/start', { name: 'My Clip.mp4', size: 12 })).json()
    assert.equal(chunk, 5)
    assert.equal((await (await piece(id, 0, bytes(5))).json()).received, 5)
    // the connection "drops": the phone asks where it is and carries on from there
    assert.equal((await (await api('/api/upload/status', { id })).json()).received, 5)
    const wrong = await piece(id, 0, bytes(5))
    assert.equal(wrong.status, 409)
    assert.equal((await wrong.json()).received, 5)
    assert.equal((await (await piece(id, 5, bytes(5))).json()).done, false)
    assert.equal((await (await piece(id, 10, bytes(2))).json()).done, true)
    const files = (await (await api('/api/upload/list')).json()).files
    assert.equal(files[0].status, 'done')
    assert.equal(files[0].name, 'My Clip.mp4')
    const job = await (await api('/api/analyze-file', { id, lang: 'ml' })).json()
    let j
    for (let i = 0; i < 60; i++) {
      j = await (await api('/api/job', { id: job.id })).json()
      if (j.status !== 'running') break
      await new Promise((r) => setTimeout(r, 50))
    }
    const args = JSON.parse(j.report.split('\n')[1])
    assert.deepEqual(args.slice(0, 5), ['analyze', '--lang', 'ml', '--title=My Clip', '--'])
    assert.ok(args[5].endsWith(`${id}.mp4`), 'the server chose the path')
    assert.ok(args[5].includes('raw'))
  })
  test('the phone cannot make the analyzer read any other file', async () => {
    for (const id of ['../../etc/passwd', 'C:\\Windows\\win.ini', '/etc/passwd', 'zzzzzzzzzzzz', '']) assert.equal((await api('/api/analyze-file', { id })).status, 400, id)
    const { id } = await (await api('/api/upload/start', { name: 'half.mp4', size: 50 })).json()
    await piece(id, 0, bytes(5))
    assert.equal((await api('/api/analyze-file', { id })).status, 400, 'an unfinished upload cannot be analysed')
  })
  test('bad starts and bad pieces are refused with a clear message', async () => {
    assert.equal((await api('/api/upload/start', { name: 'virus.exe', size: 10 })).status, 400)
    assert.equal((await api('/api/upload/start', { name: 'a.mp4', size: 5000 })).status, 400)
    const { id } = await (await api('/api/upload/start', { name: 'c.mp4', size: 6 })).json()
    assert.equal((await piece(id, 0, bytes(9))).status, 413)
    assert.equal((await fetch(`http://127.0.0.1:${port}/upload/piece?id=${id}&offset=-1`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: bytes(2) })).status, 400)
    assert.equal((await fetch(`http://127.0.0.1:${port}/upload/piece?id=${id}&offset=abc`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: bytes(2) })).status, 400)
    assert.equal((await fetch(`http://127.0.0.1:${port}/upload/piece?id=${id}&offset=0`, { method: 'POST', headers: { Authorization: `Bearer ${key}` } })).status, 400, 'empty body')
  })
  test('delete', async () => {
    const { id } = await (await api('/api/upload/start', { name: 'gone.mp4', size: 5 })).json()
    await piece(id, 0, bytes(5))
    assert.equal((await (await api('/api/upload/delete', { id })).json()).ok, true)
    assert.equal((await (await api('/api/upload/delete', { id })).json()).ok, false)
    assert.equal((await api('/api/upload/status', { id })).status, 404)
  })
  test('settings: upload folder and size limit fall back to safe values', () => {
    const c = normalizeConfig({ maxUploadMB: 'lots', uploadDir: 5 })
    assert.equal(c.maxUploadMB, 4096)
    assert.equal(c.uploadDir, '')
    assert.equal(normalizeConfig({ maxUploadMB: 500, uploadDir: ' D:\\Videos ' }).uploadDir, 'D:\\Videos')
  })
})
