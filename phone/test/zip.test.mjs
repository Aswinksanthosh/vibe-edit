import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createExports } from '../src/exports.mjs'
import { createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createShots } from '../src/shots.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'
import { isZip, readZip } from '../src/zip.mjs'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)])

function crc32(buf) {
  let c
  let crc = 0xffffffff
  for (const b of buf) {
    c = (crc ^ b) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** entries: [{ name, data, deflate?, fakeSize? }] -> a real zip file in memory (just enough of the format for the tests) */
function makeZip(entries) {
  const locals = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const raw = Buffer.from(e.data)
    const body = e.deflate ? deflateRawSync(raw) : raw
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(e.deflate ? 8 : 0, 8)
    lh.writeUInt32LE(crc32(raw), 14)
    lh.writeUInt32LE(body.length, 18)
    lh.writeUInt32LE(e.fakeSize ?? raw.length, 22)
    lh.writeUInt16LE(name.length, 26)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(e.deflate ? 8 : 0, 10)
    ch.writeUInt32LE(crc32(raw), 16)
    ch.writeUInt32LE(body.length, 20)
    ch.writeUInt32LE(e.fakeSize ?? raw.length, 24)
    ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(offset, 42)
    locals.push(lh, name, body)
    central.push(ch, name)
    offset += 30 + name.length + body.length
  }
  const cen = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cen.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cen, end])
}

describe('zip reader', () => {
  test('reads stored and deflated files, skips folders, hidden files and Mac leftovers, keeps only the file name', () => {
    const z = makeZip([
      { name: 'pics/', data: '' },
      { name: 'pics/01-home.png', data: PNG },
      { name: 'pics/02-sound.jpg', data: JPG, deflate: true },
      { name: '__MACOSX/pics/._01-home.png', data: 'junk' },
      { name: 'pics/.hidden.png', data: PNG },
    ])
    assert.equal(isZip(z), true)
    const r = readZip(z)
    assert.deepEqual(r.map((x) => x.name), ['01-home.png', '02-sound.jpg'])
    assert.deepEqual(r.map((x) => x.data.equals(x.name.endsWith('png') ? PNG : JPG)), [true, true])
  })
  test('something that is not a zip, or is cut off, is refused with a plain message', () => {
    assert.throws(() => readZip(Buffer.from('hello this is not a zip file at all')), /not a zip/)
    const z = makeZip([{ name: 'a.png', data: PNG }])
    assert.throws(() => readZip(z.subarray(0, z.length - 10)), /damaged/)
  })
  test('a zip bomb cannot grow past the cap, even when the header lies about the size', () => {
    const big = Buffer.alloc(30 * 1024 * 1024, 0)
    const z = makeZip([{ name: 'bomb.png', data: big, deflate: true, fakeSize: 10 }, { name: 'ok.png', data: PNG }])
    assert.ok(z.length < 200000, 'it is tiny on disk')
    const r = readZip(z, { maxEntry: 1024 * 1024 })
    assert.deepEqual(r.map((x) => x.name), ['ok.png'])
    assert.throws(() => readZip(makeZip([{ name: 'a.png', data: PNG }, { name: 'b.png', data: PNG }]), { maxTotal: 60 }), /too much/)
  })
  test('at most maxFiles entries are read', () => {
    const z = makeZip(Array.from({ length: 10 }, (_, i) => ({ name: `p${i}.png`, data: PNG })))
    assert.equal(readZip(z, { maxFiles: 4 }).length, 4)
  })
})

describe('adding a zip of screenshots', () => {
  let server, port, key, p1
  before(async () => {
    const base = mkdtempSync(join(tmpdir(), 'zip-'))
    writeFileSync(join(base, 'vibe.py'), '')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    const uploads = createUploads({ dir: join(base, 'raw') })
    const projects = createProjects({ file: join(base, 'raw', 'projects.json') })
    p1 = projects.create('Demo', 'horizontal').project
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, uploads, projects, shots: createShots({ dir: join(base, 'raw', 'shots') }), exports: createExports({ dir: join(base, 'x') }), uploadsDir: join(base, 'raw'), vibe: createVibe({ dir: base, command: [process.execPath, '-e', ''] }) })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const up = (name, body, k = key) => fetch(`http://127.0.0.1:${port}/upload/shot?project=${p1.id}&name=${encodeURIComponent(name)}&zip=1`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body })
  const list = async () => (await (await fetch(`http://127.0.0.1:${port}/api/shots/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ project: p1.id }) })).json()).shots

  test('only a paired phone can add; a file that is not a zip is refused', async () => {
    assert.equal((await up('a.zip', makeZip([{ name: 'a.png', data: PNG }]), '')).status, 401)
    assert.equal((await up('a.zip', Buffer.from('not a zip at all, just words'))).status, 400)
    assert.equal((await up('a.zip', makeZip([{ name: 'notes.txt', data: 'hello' }]))).status, 400, 'no pictures inside')
  })
  test('every picture in the zip is added, in natural name order, and the others are skipped', async () => {
    const z = makeZip([{ name: 'shots/10-last.png', data: PNG }, { name: 'shots/2-second.jpg', data: JPG, deflate: true }, { name: 'shots/1-first.png', data: PNG }, { name: 'shots/readme.txt', data: 'hi' }])
    const r = await up('pack.zip', z)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { added: 3, skipped: 1 })
    assert.deepEqual((await list()).map((s) => [s.number, s.name]), [[1, '1-first'], [2, '2-second'], [3, '10-last']])
  })
})
