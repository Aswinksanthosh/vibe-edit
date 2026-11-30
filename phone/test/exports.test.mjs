import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { VARIANTS, buildComposition } from '../../graphics/template.mjs'
import { nodeOk } from '../../graphics/test.mjs'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports, rangeOf } from '../src/exports.mjs'
import { createApp } from '../src/server.mjs'
import { createVibe } from '../src/vibe.mjs'

describe('range header', () => {
  test('parses the forms a phone sends and refuses nonsense', () => {
    assert.deepEqual(rangeOf('bytes=0-99', 1000), { start: 0, end: 99 })
    assert.deepEqual(rangeOf('bytes=500-', 1000), { start: 500, end: 999 })
    assert.deepEqual(rangeOf('bytes=-100', 1000), { start: 900, end: 999 })
    assert.deepEqual(rangeOf('bytes=900-5000', 1000), { start: 900, end: 999 }, 'end is clamped')
    assert.equal(rangeOf(undefined, 1000), null)
    for (const bad of ['bytes=1000-', 'bytes=5-2', 'bytes=-', 'bytes=-0', 'items=0-5', 'bytes=0-5,10-20', 'bytes=a-b']) assert.equal(rangeOf(bad, 1000), 'bad', bad)
  })
})

describe('exports folder', () => {
  test('lists only video files with safe names, newest first; paths only for listed names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ex-'))
    writeFileSync(join(dir, 'a.mp4'), 'x')
    writeFileSync(join(dir, 'b.webm'), 'y')
    writeFileSync(join(dir, 'notes.txt'), 'z')
    writeFileSync(join(dir, '.hidden.mp4'), 'z')
    mkdirSync(join(dir, 'sub.mp4'))
    const e = createExports({ dir })
    assert.deepEqual(e.list().map((f) => f.name).sort(), ['a.mp4', 'b.webm'])
    assert.ok(e.pathOf('a.mp4').endsWith('a.mp4'))
    for (const bad of ['../a.mp4', 'a.mp4/../a.mp4', 'notes.txt', '/etc/passwd', 'C:\\x.mp4', '', null, undefined, 'nope.mp4', '..\\a.mp4']) assert.equal(e.pathOf(bad), null, String(bad))
    assert.equal(e.typeOf('b.webm'), 'video/webm')
    assert.equal(e.remove('a.mp4'), true)
    assert.equal(e.remove('a.mp4'), false)
    assert.equal(createExports({ dir: join(dir, 'missing') }).list().length, 0)
  })
})

describe('exports over http', () => {
  let server, port, key, dir
  const body = Buffer.alloc(100_000, 3)
  before(async () => {
    const base = mkdtempSync(join(tmpdir(), 'exh-'))
    dir = join(base, 'exports')
    mkdirSync(dir)
    writeFileSync(join(dir, 'clip.mp4'), body)
    writeFileSync(join(dir, 'My Clip (1).webm'), body)
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    writeFileSync(join(base, 'vibe.py'), '')
    writeFileSync(join(base, 'fake-gfx.mjs'), 'console.error("@@PROGRESS 50 Rendering"); console.log("# Graphics ok")\n')
    const vibe = createVibe({ dir: base, command: [process.execPath, '-e', '0'], graphics: [process.execPath, join(base, 'fake-gfx.mjs')] })
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, vibe, exports: createExports({ dir }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const get = (path, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { headers })
  const api = (path, b = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(b) })

  test('needs the pairing key (as ?k=), and nothing else gets in', async () => {
    assert.equal((await get('/export/clip.mp4')).status, 401)
    assert.equal((await get(`/export/clip.mp4?k=${'x'.repeat(30)}`)).status, 401)
    assert.equal((await get(`/export/clip.mp4?k=${key}`)).status, 200)
  })
  test('serves the whole file, with the right type', async () => {
    const r = await get(`/export/clip.mp4?k=${key}`)
    assert.equal(r.headers.get('content-type'), 'video/mp4')
    assert.equal(r.headers.get('accept-ranges'), 'bytes')
    assert.equal(Buffer.from(await r.arrayBuffer()).length, 100_000)
    assert.equal((await get(`/export/My%20Clip%20(1).webm?k=${key}`)).headers.get('content-type'), 'video/webm')
  })
  test('seeking works: 206 with exactly the asked bytes', async () => {
    const r = await get(`/export/clip.mp4?k=${key}`, { Range: 'bytes=1000-1999' })
    assert.equal(r.status, 206)
    assert.equal(r.headers.get('content-range'), 'bytes 1000-1999/100000')
    assert.equal(Buffer.from(await r.arrayBuffer()).length, 1000)
    const tail = await get(`/export/clip.mp4?k=${key}`, { Range: 'bytes=99000-' })
    assert.equal(tail.headers.get('content-range'), 'bytes 99000-99999/100000')
    assert.equal((await get(`/export/clip.mp4?k=${key}`, { Range: 'bytes=200000-' })).status, 416)
  })
  test('download asks the browser to save the file', async () => {
    const r = await get(`/export/clip.mp4?k=${key}&dl=1`)
    assert.match(r.headers.get('content-disposition'), /attachment; filename="clip\.mp4"/)
  })
  test('unknown names and path tricks are 404', async () => {
    for (const p of ['nope.mp4', '..%2Fvibe.py', '%2e%2e%2fp.json', 'sub%2Fclip.mp4', '%5C..%5Cp.json', 'clip.mp4%00', '%E0%A4%A']) assert.equal((await get(`/export/${p}?k=${key}`)).status, 404, p)
  })
  test('list and delete need the key and only delete listed files', async () => {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/exports/list`, { method: 'POST', body: '{}' })).status, 401)
    assert.equal((await (await api('/api/exports/list')).json()).files.length, 2)
    assert.equal((await (await api('/api/exports/delete', { name: '../p.json' })).json()).ok, false)
    writeFileSync(join(dir, 'temp.mp4'), 'x')
    assert.equal((await (await api('/api/exports/delete', { name: 'temp.mp4' })).json()).ok, true)
  })
  test('the graphics test runs as a normal job and reports', async () => {
    const { id } = await (await api('/api/graphics-test')).json()
    let j
    for (let i = 0; i < 60; i++) {
      j = await (await api('/api/job', { id })).json()
      if (j.status !== 'running') break
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.equal(j.status, 'done')
    assert.match(j.report, /Graphics ok/)
    assert.equal(j.url, 'Motion graphics test')
  })
})

describe('graphics template and runner', () => {
  test('the animation is a complete composition with no outside addresses (renders offline, nothing is fetched)', () => {
    for (const v of VARIANTS) {
      const html = buildComposition({ background: v.background })
      assert.match(html, /data-composition-id="main"/)
      assert.match(html, /window\.__timelines\["main"\]/)
      assert.ok(html.includes(`--ground: ${v.background};`))
      assert.ok(!/https?:\/\//.test(html), 'no CDN or other address')
      assert.match(html, /node_modules\/gsap\/dist\/gsap\.min\.js/)
    }
  })
  test('text is escaped (a title can never inject markup)', () => {
    const html = buildComposition({ title: '<img src=x onerror=alert(1)>', pill: '"quoted" & more' })
    assert.ok(!html.includes('<img'))
    assert.ok(html.includes('&lt;img'))
    assert.ok(html.includes('&quot;quoted&quot; &amp; more'))
  })
  test('three variants: dark and green are mp4, transparent is webm', () => {
    assert.deepEqual(VARIANTS.map((v) => [v.key, v.format]), [['dark', 'mp4'], ['green', 'mp4'], ['transparent', 'webm']])
    assert.equal(VARIANTS[1].background, '#00ff00')
  })
  test('node version check: HyperFrames needs 22.19 or newer', () => {
    for (const ok of ['22.19.0', '22.23.5', '24.0.0', '23.1.0']) assert.equal(nodeOk(ok), true, ok)
    for (const bad of ['20.11.0', '22.18.9', '18.0.0', '22.0.0']) assert.equal(nodeOk(bad), false, bad)
  })
})
