import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createApp } from '../src/server.mjs'
import { readLaptop } from '../src/laptop.mjs'
import { resolveTheme } from '../src/themes.mjs'
import { checkUrl, createVibe } from '../src/vibe.mjs'

describe('checkUrl', () => {
  test('accepts normal links from known sites', () => {
    assert.equal(checkUrl('https://www.instagram.com/reel/Cabc123/?igsh=x').url, 'https://www.instagram.com/reel/Cabc123/?igsh=x')
    assert.ok(checkUrl('https://youtu.be/abc').url)
    assert.ok(checkUrl('  https://vm.tiktok.com/ZM123/  ').url)
  })
  test('refuses file paths, other sites, home-network addresses, tricks and options', () => {
    for (const bad of ['', 'C:\\Users\\me\\video.mp4', '/etc/passwd', 'file:///etc/passwd', 'http://192.168.1.1/x', 'http://localhost:8800/', 'https://evil.com/instagram.com',
      'https://instagram.com.evil.com/x', 'https://user:pw@instagram.com/x', '--help', '-o /tmp/x', `https://instagram.com/${'a'.repeat(600)}`]) assert.ok(checkUrl(bad).error, bad)
  })
})

let dir, fake, auth, key, server, port
const call = (path, body) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body ?? {}) })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function finished(id) {
  for (let i = 0; i < 60; i++) {
    const j = await (await call('/api/job', { id })).json()
    if (j.status !== 'running') return j
    await wait(100)
  }
  throw new Error('job never finished')
}

before(async () => {
  const base = mkdtempSync(join(tmpdir(), 'vibe-'))
  dir = join(base, 'vibe-edit')
  mkdirSync(join(dir, 'out', 'abcdef12'), { recursive: true })
  writeFileSync(join(dir, 'vibe.py'), '')
  writeFileSync(join(dir, 'out', 'abcdef12', 'report.md'), '# Old reel\nbody\n')
  mkdirSync(join(dir, 'out', '..hidden'), { recursive: true })
  fake = join(base, 'fake-vibe.mjs')
  writeFileSync(fake, `const a = process.argv.slice(2)
if (a[4].includes('fail')) { console.error('login required'); process.exit(1) }
if (a[4].includes('slow')) { console.error('@@PROGRESS 10 Downloading the video'); setTimeout(() => {}, 30000) } else {
console.error('/usr/lib/x.py:1: UserWarning: noise\\n  warnings.warn(message)')
console.error('@@PROGRESS 40 Measuring')
setTimeout(() => console.error('@@PROGRESS 70 Transcribing the speech\\r\\n\\r  4%|### |'), 150)
setTimeout(() => console.log('# Fake report\\nargs: ' + JSON.stringify(a)), 400)
}
`)
  auth = createAuth({ file: join(base, 'phones.json') })
  key = auth.add('t').key
  const vibe = createVibe({ dir, command: [process.execPath, fake] })
  server = createApp({ laptop: () => ({ name: 'ROG', theme: resolveTheme('neon', 'ROG') }), config: normalizeConfig({ allow: ['loopback'] }), auth, vibe })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  port = server.address().port
})
after(() => server.close())

describe('phone api', () => {
  test('state lists earlier reports (and ignores odd folders)', async () => {
    const s = await (await call('/api/state')).json()
    assert.equal(s.available, true)
    assert.deepEqual(s.reports.map((r) => r.title), ['Old reel'])
    assert.equal(s.running, null)
  })
  test('refuses bad links with a 400 and starts nothing', async () => {
    for (const url of ['C:\\x.mp4', 'https://example.com/v', '--help']) assert.equal((await call('/api/analyze', { url })).status, 400, url)
    assert.equal((await call('/api/analyze', { url: 'https://youtu.be/x', lang: 'fr' })).status, 400)
  })
  test('runs a job, shows progress, then returns the report; the link is a single argument after --', async () => {
    const r = await call('/api/analyze', { url: 'https://www.instagram.com/reel/ok/', lang: 'ml' })
    assert.equal(r.status, 200)
    const { id } = await r.json()
    await wait(150)
    const mid = await (await call('/api/job', { id })).json()
    assert.equal(mid.status, 'running')
    assert.match(mid.progress, /Measuring|Transcribing/)
    assert.ok(mid.percent >= 40 && mid.percent <= 70)
    assert.doesNotMatch(mid.progress, /warn/)
    assert.equal((await call('/api/analyze', { url: 'https://youtu.be/second' })).status, 400, 'one at a time')
    const done = await finished(id)
    assert.equal(done.status, 'done')
    assert.match(done.report, /# Fake report/)
    assert.deepEqual(JSON.parse(done.report.split('args: ')[1]), ['analyze', '--lang', 'ml', '--', 'https://www.instagram.com/reel/ok/'])
  })
  test('a failing job reports the error text', async () => {
    const { id } = await (await call('/api/analyze', { url: 'https://www.instagram.com/reel/fail/' })).json()
    const j = await finished(id)
    assert.equal(j.status, 'error')
    assert.match(j.error, /login required/)
  })
  test('reports are read only by an 8-character id', async () => {
    assert.match((await (await call('/api/report', { id: 'abcdef12' })).json()).report, /Old reel/)
    for (const id of ['../../etc', '..hidden', 'zzzzzzzz', '']) assert.equal((await call('/api/report', { id })).status, 404, id)
  })
  test('needs a paired phone', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/vibe/state`, { method: 'POST', body: '{}' })
    assert.equal(res.status, 401)
  })
})

describe('stop, delete, clear', () => {
  test('stop ends a running video', async () => {
    const { id } = await (await call('/api/analyze', { url: 'https://www.instagram.com/reel/slow/' })).json()
    await wait(300)
    assert.equal((await call('/api/clear')).status, 409, 'cannot clear while one runs')
    assert.equal((await (await call('/api/stop', { id })).json()).ok, true)
    const j = await finished(id)
    assert.equal(j.status, 'stopped')
    assert.equal((await (await call('/api/stop', { id })).json()).ok, false)
    assert.equal((await (await call('/api/state')).json()).running, null)
  })
  test('delete removes one report and only by an 8-character id', async () => {
    mkdirSync(join(dir, 'out', 'deadbeef'), { recursive: true })
    writeFileSync(join(dir, 'out', 'deadbeef', 'report.md'), '# Temp\n')
    assert.ok((await (await call('/api/state')).json()).reports.some((r) => r.id === 'deadbeef'))
    for (const id of ['../out', '..hidden', 'zzzzzzzz', '', 'deadbeef/../abcdef12']) assert.equal((await (await call('/api/delete', { id })).json()).ok, false, id)
    assert.equal((await (await call('/api/delete', { id: 'deadbeef' })).json()).ok, true)
    assert.ok(!(await (await call('/api/state')).json()).reports.some((r) => r.id === 'deadbeef'))
    assert.equal((await (await call('/api/delete', { id: 'deadbeef' })).json()).ok, false)
  })
  test('clear removes every report', async () => {
    const r = await (await call('/api/clear')).json()
    assert.ok(r.removed >= 1)
    assert.deepEqual((await (await call('/api/state')).json()).reports, [])
  })
  test('need a paired phone', async () => {
    for (const path of ['/api/stop', '/api/delete', '/api/clear']) assert.equal((await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: '{}' })).status, 401, path)
  })
})

describe('page and network', () => {
  test('the page, script, style and icons are served; the page has no inline code', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors http:\/\/\*:8800(;|$)/, 'only the hub\'s page may show this page in a frame')
    const html = await res.text()
    assert.match(html, /<title>Vibe Edit<\/title>/)
    assert.ok(!/<script>|onclick=|style=/.test(html))
    assert.match(await (await fetch(`http://127.0.0.1:${port}/app.js`)).text(), /Authorization: `Bearer/)
    for (const f of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) {
      const r = await fetch(`http://127.0.0.1:${port}/${f}`)
      assert.equal(Buffer.from(await r.arrayBuffer()).subarray(1, 4).toString(), 'PNG', f)
    }
    const m = await (await fetch(`http://127.0.0.1:${port}/manifest.webmanifest?k=${key}`)).json()
    assert.equal(m.name, 'Vibe Edit · ROG')
    assert.match(await (await fetch(`http://127.0.0.1:${port}/theme.css`)).text(), /--accent:#ff5fae/, 'the laptop\'s colour')
    assert.equal(m.start_url, `/?k=${key}`)
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/manifest.webmanifest?k=bad`)).json()).start_url, '/')
  })
  test('the laptop name and colour are read from the hub\'s settings on the same laptop (read only)', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const f = join(mkdtempSync(join(tmpdir(), 'lp-')), 'config.json')
    writeFileSync(f, JSON.stringify({ name: 'Asus <2>', theme: 'tactical', root: '/secret' }))
    const l = readLaptop(f)
    assert.equal(l.name, 'Asus 2')
    assert.equal(l.theme.id, 'tactical')
    assert.deepEqual(Object.keys(l), ['name', 'theme', 'hubPort'], 'nothing else of the hub\'s settings is used')
    const none = readLaptop(join(tmpdir(), 'nope-does-not-exist.json'))
    assert.ok(none.name && none.theme.accent, 'no hub yet: the computer\'s own name and an automatic colour')
  })
  test('settings fall back to safe defaults', () => {
    const c = normalizeConfig({ port: 80, allow: ['everyone'], videoHosts: ['ok.com', 'bad host!'] })
    assert.equal(c.port, 8802)
    assert.deepEqual(c.allow, ['loopback', 'tailscale'])
    assert.deepEqual(c.videoHosts, ['ok.com'])
  })
})
