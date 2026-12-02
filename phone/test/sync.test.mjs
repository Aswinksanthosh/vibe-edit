import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports } from '../src/exports.mjs'
import { createLibrary } from '../src/library.mjs'
import { createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createSync, safeSegments } from '../src/sync.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 8000) {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return
    await wait(15)
  }
  throw new Error('timed out')
}
const put = (file, text, mtimeSec) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
  if (mtimeSec) utimesSync(file, mtimeSec, mtimeSec)
}

/** One pretend laptop: its folders, and (when asked) its Vibe Edit server. */
async function laptop(name, { serve = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `lap-${name}-`))
  const roots = { raw: join(dir, 'raw'), out: join(dir, 'out'), exports: join(dir, 'exports'), projects: join(dir, 'Projects') }
  for (const r of Object.values(roots)) mkdirSync(r, { recursive: true })
  const sync = createSync({ roots, projectsFile: join(roots.raw, 'projects.json'), peersFile: join(dir, 'peers.json'), hostOk: () => true, freeBytes: () => Infinity })
  const out = { dir, roots, sync }
  if (serve) {
    const auth = createAuth({ file: join(dir, 'phones.json') })
    out.key = auth.add('x').key
    writeFileSync(join(dir, 'vibe.py'), '')
    out.server = createApp({
      config: normalizeConfig({ allow: ['loopback'] }), auth, sync, laptop: () => ({ name, theme: { accent: '#fff', bg: '#000', card: '#111', look: 'clean' }, hubPort: 8800 }),
      uploads: createUploads({ dir: roots.raw }), projects: createProjects({ file: join(roots.raw, 'projects.json') }), library: createLibrary({ base: roots.projects }), exports: createExports({ dir: roots.exports }),
      vibe: createVibe({ dir, command: [process.execPath, '-e', '0'] }),
    })
    await new Promise((r) => out.server.listen(0, '127.0.0.1', r))
    out.url = `http://127.0.0.1:${out.server.address().port}/?k=${out.key}`
    out.port = out.server.address().port
  }
  return out
}

describe('safe paths', () => {
  test('only plain relative paths inside a folder are accepted', () => {
    assert.deepEqual(safeSegments('a/b.mp4'), ['a', 'b.mp4'])
    for (const bad of ['', '..', '../x', 'a/../x', '/abs', 'a//b', 'a\\b', 'C:/x', 'a/./b', 'x\u0000y', 'a/b?']) assert.equal(safeSegments(bad), null, JSON.stringify(bad))
  })
})

describe('adding a laptop', () => {
  test('only Tailscale addresses with a pairing key are accepted by default', () => {
    const dir = mkdtempSync(join(tmpdir(), 'peer-'))
    const s = createSync({ roots: { raw: dir }, projectsFile: join(dir, 'p.json'), peersFile: join(dir, 'peers.json') })
    const KEY = 'AbCdEfGhIjKlMnOpQrStUvWx_-12'
    assert.match(s.peers.add('ROG', `http://100.76.1.2:8802/?k=${KEY}`).peer.address, /^100\.76\.1\.2:8802$/)
    assert.match(s.peers.add('X', `http://my-laptop.tail1234.ts.net:8802/?k=${KEY}`).peer.name, /X/)
    for (const bad of [`http://192.168.1.5:8802/?k=${KEY}`, `http://example.com:8802/?k=${KEY}`, `http://127.0.0.1:8802/?k=${KEY}`, `https://100.76.1.2:8802/?k=${KEY}`, `http://100.76.1.2:8802/`, `http://100.76.1.2:8802/?k=short`, 'nonsense', `http://100.76.1.2:80/?k=${KEY}`])
      assert.ok(s.peers.add('bad', bad).error, bad)
    assert.equal(s.peers.list().length, 2)
    assert.equal(JSON.stringify(s.peers.list()).includes(KEY), false, 'the key never leaves this laptop')
    assert.equal(s.peers.remove(s.peers.list()[0].id), true)
  })
})

describe('what a laptop offers', () => {
  let a
  before(async () => {
    a = await laptop('A', { serve: true })
    put(join(a.roots.raw, 'v1.mp4'), 'VIDEO-1')
    put(join(a.roots.raw, 'queue.json'), '{"secret":1}')
    put(join(a.roots.raw, 'half.part'), 'partial')
    put(join(a.roots.exports, 'final.mp4'), 'FINAL')
    writeFileSync(join(a.dir, 'outside.txt'), 'NOT SHARED')
    try {
      symlinkSync(join(a.dir, 'outside.txt'), join(a.roots.raw, 'link.txt'))
    } catch {
      // no symlink rights: the test below still checks the other things
    }
  })
  after(() => a.server.close())
  const get = (path, key = a.key, headers = {}) => fetch(`http://127.0.0.1:${a.port}${path}`, { headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } })

  test('the list leaves out the queue, unfinished uploads and links; files need a key and stay inside their folder', async () => {
    const names = a.sync.manifest().map((f) => `${f.root}/${f.path}`).sort()
    assert.deepEqual(names, ['exports/final.mp4', 'raw/v1.mp4'])
    assert.equal((await get('/sync/file/raw/v1.mp4', '')).status, 401)
    assert.equal(await (await get('/sync/file/raw/v1.mp4')).text(), 'VIDEO-1')
    assert.equal((await get('/sync/file/raw/..%2Foutside.txt')).status, 404)
    assert.equal((await get('/sync/file/raw/%2e%2e/outside.txt')).status, 404)
    assert.equal((await get('/sync/file/nope/v1.mp4')).status, 404)
    assert.equal((await get('/sync/file/raw/link.txt')).status, 404, 'a link is never followed')
    assert.equal((await get('/sync/file/raw/queue.json')).status, 404, 'what the list never offers is not served either')
    assert.equal((await get('/sync/file/raw/half.part')).status, 404)
  })
  test('a partial download can continue (Range)', async () => {
    const r = await get('/sync/file/raw/v1.mp4', a.key, { Range: 'bytes=3-' })
    assert.equal(r.status, 206)
    assert.equal(await r.text(), 'EO-1')
  })
})

describe('sync from another laptop', () => {
  let a, b
  before(async () => {
    a = await laptop('A', { serve: true })
    b = await laptop('B')
    // A has projects, videos, reports, a finished video, a reference video, things that must not travel
    writeFileSync(join(a.roots.raw, 'projects.json'), JSON.stringify([
      { id: 'aaaaaaaa', name: 'Shared', format: 'vertical', folder: 'Shared', created: 1 },
      { id: 'bbbbbbbb', name: 'Only on A', format: 'horizontal', folder: 'Only on A', created: 2 },
      { id: 'cccccccc', name: 'Clash', format: 'square', folder: 'Clash', created: 3 },
    ]))
    put(join(a.roots.raw, 'v1.mp4'), 'VIDEO-ONE', 1_700_000_000)
    put(join(a.roots.raw, 'v1.json'), '{"id":"v1"}', 1_700_000_000)
    put(join(a.roots.raw, 'plans', 'p1.json'), '{}', 1_700_000_000)
    put(join(a.roots.out, 'rep1', 'report.md'), '# report', 1_700_000_000)
    put(join(a.roots.out, 'rep1', 'video.mp4'), 'REFERENCE-VIDEO', 1_700_000_000)
    put(join(a.roots.exports, 'final.mp4'), 'FINAL-VIDEO', 1_700_000_000)
    put(join(a.roots.raw, 'queue.json'), '{"x":1}')
    put(join(a.roots.projects, 'Shared', 'orig.mp4'), 'ORIGINAL')
    put(join(a.roots.raw, 'newer-on-a.txt'), 'A-SIDE-NEW', 1_700_000_900)
    put(join(a.roots.raw, 'older-on-a.txt'), 'A-SIDE-OLD', 1_600_000_000)
    // B has its own things
    writeFileSync(join(b.roots.raw, 'projects.json'), JSON.stringify([
      { id: 'aaaaaaaa', name: 'Shared', format: 'vertical', folder: 'Shared', created: 1 },
      { id: 'dddddddd', name: 'Clash', format: 'vertical', folder: 'Clash', created: 4 },
      { id: 'eeeeeeee', name: 'Only on B', format: 'square', folder: 'Only on B', created: 5 },
    ]))
    put(join(b.roots.raw, 'mine.mp4'), 'MY-OWN')
    put(join(b.roots.raw, 'newer-on-a.txt'), 'B-old', 1_600_000_000) // older here: replaced
    put(join(b.roots.raw, 'older-on-a.txt'), 'B-NEWER-VERSION', 1_700_000_500) // newer here: kept
    put(join(b.roots.raw, 'v1.mp4'), 'VIDEO-ONE', 1_700_000_000) // same size: already here
  })
  after(() => a.server.close())
  const finished = async () => {
    await until(() => !b.sync.status().running)
    return b.sync.status()
  }
  const peerOf = () => b.sync.peers.list()[0].id

  test('copies what is missing, replaces older, keeps newer, skips same, never deletes, merges the project list', async () => {
    assert.ok(b.sync.peers.add('Laptop A', a.url).peer)
    assert.deepEqual(b.sync.start(peerOf()), { started: true })
    const st = await finished()
    assert.equal(st.phase, 'done', st.message)
    const read = (p) => readFileSync(p, 'utf8')
    assert.equal(read(join(b.roots.raw, 'v1.json')), '{"id":"v1"}')
    assert.equal(read(join(b.roots.raw, 'plans', 'p1.json')), '{}')
    assert.equal(read(join(b.roots.out, 'rep1', 'report.md')), '# report')
    assert.equal(read(join(b.roots.exports, 'final.mp4')), 'FINAL-VIDEO')
    assert.equal(existsSync(join(b.roots.out, 'rep1', 'video.mp4')), false, 'reference videos only when asked')
    assert.equal(existsSync(join(b.roots.projects, 'Shared', 'orig.mp4')), false, 'original folders only when asked')
    assert.equal(existsSync(join(b.roots.raw, 'queue.json')), false)
    assert.equal(read(join(b.roots.raw, 'newer-on-a.txt')), 'A-SIDE-NEW', 'an older copy here is replaced')
    assert.equal(read(join(b.roots.raw, 'older-on-a.txt')), 'B-NEWER-VERSION', 'a newer copy here is kept')
    assert.equal(read(join(b.roots.raw, 'mine.mp4')), 'MY-OWN', 'nothing of ours is deleted')
    assert.ok(st.kept >= 1 && st.copied >= 5 && st.skipped >= 1, JSON.stringify(st))
    const projects = JSON.parse(read(join(b.roots.raw, 'projects.json')))
    assert.deepEqual(projects.map((p) => p.name).sort(), ['Clash', 'Clash (Laptop A)', 'Only on A', 'Only on B', 'Shared'])
    assert.equal(projects.filter((p) => p.id === 'dddddddd')[0].format, 'vertical', 'our own project is untouched')
    assert.equal(st.projectsAdded, 2)
    assert.equal(new Set(projects.map((p) => p.folder.toLowerCase())).size, projects.length, 'every project has its own folder')
  })
  test('run again: nothing more to copy; with the options it also takes reference videos and original folders', async () => {
    b.sync.start(peerOf())
    let st = await finished()
    assert.equal(st.copied, 0)
    b.sync.start(peerOf(), { referenceVideos: true, originals: true })
    st = await finished()
    assert.equal(readFileSync(join(b.roots.out, 'rep1', 'video.mp4'), 'utf8'), 'REFERENCE-VIDEO')
    assert.equal(readFileSync(join(b.roots.projects, 'Shared', 'orig.mp4'), 'utf8'), 'ORIGINAL')
    assert.equal(st.phase, 'done')
  })
  test('an interrupted copy continues where it stopped', async () => {
    put(join(a.roots.exports, 'big.mp4'), 'ABCDEFGHIJKLMNOP', 1_700_000_100)
    writeFileSync(join(b.roots.exports, 'big.mp4.syncpart'), 'ABCDEF') // the first bytes arrived before the connection broke
    b.sync.start(peerOf())
    const st = await finished()
    assert.equal(st.phase, 'done', st.message)
    assert.equal(readFileSync(join(b.roots.exports, 'big.mp4'), 'utf8'), 'ABCDEFGHIJKLMNOP')
    assert.equal(existsSync(join(b.roots.exports, 'big.mp4.syncpart')), false)
  })
  test('a wrong pairing key is explained, and a sync that cannot start says why', async () => {
    const wrong = b.sync.peers.add('Wrong', a.url.replace(/k=.*/, 'k=ZzZzZzZzZzZzZzZzZzZzZzZz')).peer
    b.sync.start(wrong.id)
    const st = await finished()
    assert.equal(st.phase, 'failed')
    assert.match(st.message, /did not accept/)
    assert.match(b.sync.start('00000000').error, /Add the other laptop/)
  })
  test('it stops when no room is left on this laptop', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'full-'))
    const c = createSync({ roots: { raw: join(dir, 'raw'), out: join(dir, 'out'), exports: join(dir, 'exports') }, projectsFile: join(dir, 'raw', 'projects.json'), peersFile: join(dir, 'p.json'), hostOk: () => true, freeBytes: () => 10 })
    mkdirSync(join(dir, 'raw'), { recursive: true })
    c.peers.add('A', a.url)
    c.start(c.peers.list()[0].id)
    await until(() => !c.status().running)
    assert.equal(c.status().phase, 'failed')
    assert.match(c.status().message, /free space/)
  })
})

describe('the routes', () => {
  test('a phone can add a laptop, start a sync and read its progress; the invite link is a fresh pairing', async () => {
    const a = await laptop('A', { serve: true })
    put(join(a.roots.exports, 'f.mp4'), 'FFF', 1_700_000_000)
    const b = await laptop('B', { serve: true })
    const call = (l, path, body = {}, key = l.key) => fetch(`http://127.0.0.1:${l.port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) })
    assert.equal((await call(b, '/api/sync/peers', {}, '')).status, 401)
    const added = await (await call(b, '/api/sync/peer-add', { name: 'A', url: a.url })).json()
    assert.ok(added.peer.id)
    assert.equal((await call(b, '/api/sync/peer-add', { name: 'bad', url: 'http://example.com:8802/?k=AbCdEfGhIjKlMnOpQrStUvWx_-12' })).status, 200, 'this test laptop allows any host')
    assert.equal((await call(b, '/api/sync/start', { peer: added.peer.id })).status, 200)
    await until(async () => !(await (await call(b, '/api/sync/status')).json()).running)
    assert.equal(readFileSync(join(b.roots.exports, 'f.mp4'), 'utf8'), 'FFF')
    const { peers, status } = await (await call(b, '/api/sync/peers')).json()
    assert.equal(peers.length, 2)
    assert.equal(status.phase, 'done')
    assert.equal(JSON.stringify(peers).includes('AbCdEf'), false)
    // without an invite function the route says so
    assert.equal((await call(a, '/api/sync/invite')).status, 404)
    a.server.close()
    b.server.close()
  })
})
