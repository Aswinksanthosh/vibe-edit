import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports } from '../src/exports.mjs'
import { parsePlan } from '../src/plan.mjs'
import { createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createShots, imageType } from '../src/shots.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)])

describe('screenshots store', () => {
  test('the type comes from the first bytes, never from the name', () => {
    assert.equal(imageType(PNG), '.png')
    assert.equal(imageType(JPG), '.jpg')
    assert.equal(imageType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)])), '.webp')
    assert.equal(imageType(Buffer.from('<svg onload=alert(1)>............')), '')
    assert.equal(imageType(Buffer.alloc(0)), '')
  })
  test('pictures added in the same millisecond (a whole zip) keep the order they were added in', () => {
    const s = createShots({ dir: mkdtempSync(join(tmpdir(), 'sh-')), now: () => 5000 })
    const names = Array.from({ length: 12 }, (_, i) => `p${i}`)
    for (const n of names) s.add(PNG, n, 'proj')
    assert.deepEqual(s.list('proj').map((x) => x.name), names)
  })
  test('pictures are stored under random ids, numbered in the order added, per project', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sh-'))
    let t = 1000
    const s = createShots({ dir, now: () => t++ })
    const a = s.add(PNG, '../../evil name.png', 'p1')
    const b = s.add(JPG, 'second.jpg', 'p1')
    const c = s.add(PNG, 'other.png', 'p2')
    assert.match(a.id, /^[0-9a-f]{12}$/)
    assert.deepEqual(s.list('p1').map((x) => [x.number, x.name]), [[1, 'evil name'], [2, 'second']])
    assert.deepEqual(s.list('p2').map((x) => x.number), [1])
    assert.ok(s.pathOf(a.id).startsWith(dir) && s.pathOf(a.id).endsWith('.png'))
    assert.equal(s.pathOf('../../etc/passwd'), '')
    assert.ok(s.add(Buffer.from('not a picture at all'), 'x.png', 'p1').error)
    assert.ok(s.add(Buffer.alloc(13 * 1024 * 1024, 1), 'x.png', 'p1').error)
    assert.equal(s.remove(a.id), true)
    assert.deepEqual(s.list('p1').map((x) => [x.number, x.name]), [[1, 'second']], 'later shots get new numbers')
    assert.equal(s.remove('zzzzzzzzzzzz'), false)
    assert.equal(c.error, undefined)
    assert.ok(readdirSync(dir).every((f) => /^[0-9a-f]{12}\.(png|jpg|webp|json)$/.test(f)))
  })
})

describe('plan with screenshots', () => {
  const videos = [{ id: 'v1', name: 'A.mp4', path: '/x/a.mp4' }]
  const shotList = [{ id: 's1', name: 'home', path: '/x/s1.png' }, { id: 's2', name: 'menu', path: '/x/s2.png' }]
  test('"+ Shot 2" adds the picture to the part; shots need a landscape video', () => {
    const ok = parsePlan('shape: horizontal\n| Hook | Video 1 0:00-0:10 + Shot 2 + shot 1 | hi |', videos, {}, shotList)
    assert.deepEqual(ok.errors, [])
    assert.deepEqual(ok.plan.parts[0].shots.map((s) => s.id), ['s2', 's1'])
    assert.equal(ok.plan.parts[0].ranges.length, 1)
    assert.match(parsePlan('shape: vertical\n| Video 1 0:00-0:10 + Shot 1 | hi |', videos, {}, shotList).errors[0], /landscape/)
    assert.match(parsePlan('shape: horizontal\n| Video 1 0:00-0:10 + Shot 9 | hi |', videos, {}, shotList).errors[0], /no Shot 9/)
    assert.deepEqual(parsePlan('| Video 1 0:00-0:10 | hi |', videos).plan.parts[0].shots, [])
    const t = parsePlan('shape: horizontal\n| Video 1 0:00-0:10 + Shot 1 tap 50,30 tap 40.5,75 + Shot 2@10,20 | hi |', videos, {}, shotList)
    assert.deepEqual(t.errors, [])
    assert.deepEqual(t.plan.parts[0].shots.map((s) => s.taps), [[{ x: 50, y: 30 }, { x: 40.5, y: 75 }], [{ x: 10, y: 20 }]])
    assert.match(parsePlan('shape: horizontal\n| Video 1 0:00-0:10 + Shot 1 tap 150,30 | hi |', videos, {}, shotList).errors[0], /0 to 100/)
    assert.match(parsePlan('shape: horizontal\n| Video 1 0:00-0:10 + Shot 1' + ' tap 1,1'.repeat(7) + ' | hi |', videos, {}, shotList).errors[0], /at most 6/)
  })
})

describe('screenshot routes', () => {
  let server, port, key, base, p1, shots, uploads
  before(async () => {
    base = mkdtempSync(join(tmpdir(), 'shr-'))
    writeFileSync(join(base, 'vibe.py'), '')
    const fake = join(base, 'fake.mjs')
    writeFileSync(fake, 'console.log("# Fake\\n" + JSON.stringify(process.argv.slice(2)))\n')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    uploads = createUploads({ dir: join(base, 'raw') })
    const projects = createProjects({ file: join(base, 'raw', 'projects.json') })
    p1 = projects.create('Demo', 'horizontal').project
    writeFileSync(join(base, 'a.mp4'), Buffer.alloc(2000, 3))
    await uploads.addFromLaptop(join(base, 'a.mp4'), 'a.mp4', p1.id, '')
    shots = createShots({ dir: join(base, 'raw', 'shots') })
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, uploads, projects, shots, exports: createExports({ dir: join(base, 'x') }), uploadsDir: join(base, 'raw'), vibe: createVibe({ dir: base, command: [process.execPath, fake] }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const up = (name, body, k = key, project = p1.id) => fetch(`http://127.0.0.1:${port}/upload/shot?project=${project}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body })
  const api = (path, b = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(b) })

  test('only a paired phone can add; only real pictures in a real project are kept', async () => {
    assert.equal((await up('a.png', PNG, '')).status, 401)
    assert.equal((await up('a.png', Buffer.from('hello world, not an image'))).status, 400)
    assert.equal((await up('a.png', PNG, key, 'nope')).status, 400)
    assert.equal((await up('home.png', PNG)).status, 200)
    assert.equal((await up('menu.jpg', JPG)).status, 200)
    const { shots: list } = await (await api('/api/shots/list', { project: p1.id })).json()
    assert.deepEqual(list.map((s) => [s.number, s.name]), [[1, 'home'], [2, 'menu']])
    assert.equal(JSON.stringify(list).includes(base), false, 'no laptop paths are sent to the phone')
  })
  test('a plan names the shots; the server writes their real files into the plan file', async () => {
    const r = await (await api('/api/plan/render', { project: p1.id, shape: 'horizontal', voice: 'original', text: '| Video 1 0:00-0:05 + Shot 2 | |' })).json()
    assert.equal(r.parts, undefined, 'no transcript yet, so it is refused first')
    const r2 = await (await api('/api/plan/render', { project: p1.id, shape: 'horizontal', text: '| Video 1 0:00-0:05 + Shot 2 | hello there |' })).json()
    assert.equal(r2.parts, 1)
    for (let i = 0; i < 50; i++) {
      const j = await (await api('/api/job', { id: r2.id })).json()
      if (j.status !== 'running') {
        const args = JSON.parse(j.report.split('\n')[1])
        const plan = JSON.parse(readFileSync(args[2], 'utf8'))
        assert.equal(plan.parts[0].shots.length, 1)
        assert.ok(existsSync(plan.parts[0].shots[0].file) && plan.parts[0].shots[0].file.includes('shots'))
        return
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    assert.fail('job did not finish')
  })
  test('the picture can be fetched with the key (for the tap picker), and only with it', async () => {
    const { shots: list } = await (await api('/api/shots/list', { project: p1.id })).json()
    const ok = await fetch(`http://127.0.0.1:${port}/shot/${list[0].id}?k=${key}`)
    assert.equal(ok.status, 200)
    assert.match(ok.headers.get('content-type'), /^image\//)
    assert.equal((await fetch(`http://127.0.0.1:${port}/shot/${list[0].id}`)).status, 401)
    assert.equal((await fetch(`http://127.0.0.1:${port}/shot/../../etc/passwd?k=${key}`)).status, 404)
    assert.equal((await fetch(`http://127.0.0.1:${port}/shot/${'a'.repeat(12)}?k=${key}`)).status, 404)
  })
  test('shots can be deleted', async () => {
    const { shots: list } = await (await api('/api/shots/list', { project: p1.id })).json()
    assert.equal((await (await api('/api/shots/delete', { id: list[0].id })).json()).ok, true)
    assert.equal((await (await api('/api/shots/list', { project: p1.id })).json()).shots.length, 1)
  })
})
