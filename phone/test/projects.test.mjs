import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createLibrary } from '../src/library.mjs'
import { FORMATS, createProjects } from '../src/projects.mjs'
import { createApp } from '../src/server.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createVibe } from '../src/vibe.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'pj-'))
const put = (path, n = 1000) => writeFileSync(path, Buffer.alloc(n, 5))

describe('projects', () => {
  test('create needs a name and one of the three shapes; names are tidied and unique', () => {
    const p = createProjects({ file: join(tmp(), 'p.json') })
    for (const [n, f] of [['', 'vertical'], ['   ', 'vertical'], ['A', 'tall'], ['A', ''], ['A', undefined], ['A', '__proto__']]) assert.ok(p.create(n, f).error, `${n}/${f}`)
    const a = p.create('  Phantom   Blade\u0007 reel ', 'vertical').project
    assert.equal(a.name, 'Phantom Blade reel')
    assert.match(a.id, /^[0-9a-f]{8}$/)
    assert.match(p.create('phantom blade REEL', 'square').error, /already exists/)
    assert.equal(p.create('x'.repeat(200), 'horizontal').project.name.length, 60)
    assert.deepEqual(Object.keys(FORMATS), ['vertical', 'horizontal', 'square'])
  })
  test('rename, delete, newest first, survives a restart, and a broken file is just empty', () => {
    const file = join(tmp(), 'p.json')
    let t = 1
    const p = createProjects({ file, now: () => t++ })
    const a = p.create('One', 'vertical').project
    const b = p.create('Two', 'square').project
    assert.deepEqual(p.list().map((x) => x.name), ['Two', 'One'])
    assert.match(p.rename(a.id, 'two').error, /already exists/)
    assert.equal(p.rename(a.id, 'First').project.name, 'First')
    assert.ok(p.rename('nope', 'x').error)
    assert.equal(createProjects({ file }).get(b.id).name, 'Two')
    assert.equal(p.remove(a.id), true)
    assert.equal(p.remove(a.id), false)
    writeFileSync(file, '{not json')
    assert.deepEqual(createProjects({ file }).list(), [])
  })
})

describe('laptop video library', () => {
  test('lists only videos in the named folders, two levels deep, with no paths in the answer', () => {
    const base = tmp()
    const dl = join(base, 'Downloads')
    mkdirSync(join(dl, 'Quick Share', 'deep', 'deeper'), { recursive: true })
    mkdirSync(join(dl, '.hidden'))
    mkdirSync(join(dl, 'node_modules'))
    put(join(dl, 'a.mp4'))
    put(join(dl, 'Quick Share', 'b.MOV'))
    put(join(dl, 'Quick Share', 'deep', 'c.mkv'))
    put(join(dl, 'Quick Share', 'deep', 'deeper', 'too-deep.mp4'))
    put(join(dl, 'notes.txt'))
    put(join(dl, 'empty.mp4'), 0)
    put(join(dl, '.secret.mp4'))
    put(join(dl, '.hidden', 'x.mp4'))
    put(join(dl, 'node_modules', 'y.mp4'))
    put(join(base, 'Elsewhere.mp4'))
    mkdirSync(join(dl, 'folder.mp4'))
    symlinkSync(join(base, 'Elsewhere.mp4'), join(dl, 'link.mp4'))
    const lib = createLibrary({ folders: [dl] })
    const files = lib.list()
    assert.deepEqual(files.map((f) => f.name).sort(), ['a.mp4', 'b.MOV', 'c.mkv'])
    assert.ok(files.every((f) => /^[0-9a-f]{12}$/.test(f.id) && f.folder === 'Downloads' && f.size === 1000 && !('path' in f)))
    assert.ok(!JSON.stringify(files).includes(base), 'no path leaks')
    assert.deepEqual(lib.folders(), ['Downloads'])
  })
  test('an id maps back to its file only while the file is in the listing', () => {
    const dl = join(tmp(), 'Downloads')
    mkdirSync(dl)
    put(join(dl, 'a.mp4'))
    const lib = createLibrary({ folders: [dl] })
    const id = lib.list()[0].id
    assert.equal(lib.pathOf(id).path, join(dl, 'a.mp4'))
    for (const bad of ['../x', '/etc/passwd', 'zzzzzzzzzzzz', '', undefined]) assert.equal(lib.pathOf(bad), null, String(bad))
    assert.deepEqual(createLibrary({ folders: [join(dl, 'missing')] }).list(), [])
  })
})

describe('uploads: projects, moving, adding from the laptop', () => {
  test('assign changes only the label; legacy videos with no label are Unsorted', async () => {
    const dir = tmp()
    const u = createUploads({ dir, chunk: 4 })
    const a = u.start('a.mp4', 4, 'aaaaaaaa')
    await u.put(a.id, 0, Buffer.alloc(4))
    writeFileSync(join(dir, 'abcabcabcabc.json'), JSON.stringify({ id: 'abcabcabcabc', name: 'old.mp4', stem: 'old', ext: '.mp4', size: 3, received: 3, status: 'done', created: 1 }))
    assert.deepEqual(u.list('').map((x) => x.name), ['old.mp4'])
    assert.deepEqual(u.list('aaaaaaaa').map((x) => x.name), ['a.mp4'])
    assert.equal(u.list().length, 2)
    assert.equal(u.assign([a.id, 'abcabcabcabc', 'ffffffffffff'], 'bbbbbbbb'), 2)
    assert.equal(u.list('bbbbbbbb').length, 2)
    assert.equal(u.list('aaaaaaaa').length, 0)
  })
  test('adding from the laptop links the file (no extra space) and deleting it never touches the original', async () => {
    const base = tmp()
    const orig = join(base, 'Trip.mp4')
    put(orig, 5000)
    const u = createUploads({ dir: join(base, 'raw') })
    const r = await u.addFromLaptop(orig, 'Trip.mp4', 'aaaaaaaa')
    assert.match(r.id, /^[0-9a-f]{12}$/)
    const mine = u.pathOf(r.id)
    assert.equal(statSync(mine).ino, statSync(orig).ino, 'a hard link, not a copy')
    assert.deepEqual(u.list('aaaaaaaa').map((x) => [x.name, x.source, x.status]), [['Trip.mp4', 'laptop', 'done']])
    assert.equal(u.remove(r.id), true)
    assert.equal(readFileSync(orig).length, 5000, 'the original is still there')
    assert.equal(u.pathOf(r.id), null)
  })
  test('if linking is impossible it copies; if there is no room or no file it says so', async () => {
    const base = tmp()
    const orig = join(base, 'a.mp4')
    put(orig, 2000)
    const failLink = () => {
      throw new Error('EXDEV')
    }
    const u = createUploads({ dir: join(base, 'raw'), link: failLink })
    const r = await u.addFromLaptop(orig, 'a.mp4', '')
    assert.notEqual(statSync(u.pathOf(r.id)).ino, statSync(orig).ino, 'a real copy')
    assert.equal(readFileSync(u.pathOf(r.id)).length, 2000)
    assert.match((await createUploads({ dir: join(base, 'raw2'), link: failLink, freeBytes: () => 10 }).addFromLaptop(orig, 'a.mp4', '')).error, /free space/)
    assert.match((await u.addFromLaptop(join(base, 'gone.mp4'), 'gone.mp4', '')).error, /gone/)
    assert.match((await u.addFromLaptop(orig, 'a.exe', '')).error, /video type/)
    assert.match((await createUploads({ dir: join(base, 'raw3'), maxBytes: 100 }).addFromLaptop(orig, 'a.mp4', '')).error, /bigger than the limit/)
  })
})

describe('project api', () => {
  let server, port, key, base, dl
  before(async () => {
    base = tmp()
    dl = join(base, 'Downloads')
    mkdirSync(dl)
    put(join(dl, 'quickshare1.mp4'), 3000)
    put(join(dl, 'quickshare2.mov'), 4000)
    writeFileSync(join(base, 'vibe.py'), '')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    const uploads = createUploads({ dir: join(base, 'raw'), chunk: 5 })
    server = createApp({
      config: normalizeConfig({ allow: ['loopback'] }), auth, uploads,
      projects: createProjects({ file: join(base, 'raw', 'projects.json') }), library: createLibrary({ folders: [dl] }),
      vibe: createVibe({ dir: base, command: [process.execPath, '-e', '0'] }),
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const api = (path, b = {}, k = key) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(b) })
  const json = async (path, b) => (await api(path, b)).json()

  test('every project, library and move route needs a paired phone', async () => {
    for (const p of ['/api/projects/list', '/api/projects/create', '/api/projects/delete', '/api/upload/assign', '/api/upload/delete-many', '/api/library/list', '/api/library/add']) assert.equal((await api(p, {}, '')).status, 401, p)
  })
  test('the whole flow: create a project, add laptop videos, upload one from the phone, move, delete', async () => {
    assert.equal((await api('/api/projects/create', { name: '', format: 'vertical' })).status, 400)
    assert.equal((await api('/api/projects/create', { name: 'X', format: 'weird' })).status, 400)
    const { project } = await json('/api/projects/create', { name: 'Project one', format: 'vertical' })
    const two = (await json('/api/projects/create', { name: 'Project two', format: 'square' })).project
    let list = await json('/api/projects/list')
    assert.deepEqual(list.projects.map((p) => [p.name, p.count]).sort(), [['Project one', 0], ['Project two', 0]])
    assert.equal(list.unsorted, 0)
    assert.equal(list.formats.vertical, '9:16 vertical')

    const lib = await json('/api/library/list')
    assert.deepEqual(lib.folders, ['Downloads'])
    assert.equal(lib.files.length, 2)
    assert.ok(lib.files.every((f) => !('path' in f)))
    const add = await json('/api/library/add', { ids: lib.files.map((f) => f.id), project: project.id })
    assert.deepEqual([add.added, add.failed], [2, []])

    const st = await json('/api/upload/start', { name: 'phone.mp4', size: 5, project: project.id })
    await fetch(`http://127.0.0.1:${port}/upload/piece?id=${st.id}&offset=0`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: Buffer.alloc(5) })
    list = await json('/api/projects/list')
    assert.equal(list.projects.find((p) => p.id === project.id).count, 3)
    const inOne = (await json('/api/upload/list', { project: project.id })).files
    assert.deepEqual(inOne.map((f) => f.source).sort(), ['laptop', 'laptop', 'phone'])
    assert.equal((await json('/api/upload/list', { project: two.id })).files.length, 0)

    const moved = await json('/api/upload/assign', { ids: inOne.slice(0, 2).map((f) => f.id), project: two.id })
    assert.equal(moved.moved, 2)
    list = await json('/api/projects/list')
    assert.deepEqual(list.projects.map((p) => p.count).sort(), [1, 2])
    assert.equal((await json('/api/upload/delete-many', { ids: [inOne[2].id] })).deleted, 1)
    // deleting a project keeps its videos as Unsorted
    const del = await json('/api/projects/delete', { id: two.id })
    assert.equal(del.moved, 2)
    list = await json('/api/projects/list')
    assert.equal(list.unsorted, 2)
    assert.equal(list.projects.length, 1)
    assert.equal((await api('/api/projects/delete', { id: two.id })).status, 404)
  })
  test('unknown projects and bad id lists are refused', async () => {
    assert.equal((await api('/api/upload/start', { name: 'a.mp4', size: 5, project: 'deadbeef' })).status, 400)
    assert.equal((await api('/api/upload/list', { project: 'deadbeef' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: [], project: '' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: ['../x'], project: '' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: ['a'.repeat(12)], project: 'deadbeef' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: 'abc', project: '' })).status, 400)
    assert.equal((await api('/api/upload/delete-many', { ids: new Array(250).fill('a'.repeat(12)) })).status, 400)
    assert.equal((await api('/api/library/add', { ids: ['../../etc/passwd'], project: '' })).status, 400)
  })
  test('library add: a vanished or invented id fails politely, others still work', async () => {
    const lib = await json('/api/library/list')
    const r = await json('/api/library/add', { ids: [lib.files[0].id, 'abababababab'], project: '' })
    assert.equal(r.added, 1)
    assert.equal(r.failed.length, 1)
    assert.match(r.failed[0].message, /no longer there/)
  })
  test('every file the page refers to is actually served, with a real type (not an error page)', async () => {
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text()
    const refs = [...html.matchAll(/(?:src|href)="([^"#?]+\.(?:js|css|svg|png))"/g)].map((m) => m[1])
    assert.ok(refs.length >= 6, `found ${refs.join(',')}`)
    for (const r of refs) {
      const res = await fetch(`http://127.0.0.1:${port}/${r}`)
      assert.equal(res.status, 200, r)
      assert.doesNotMatch(res.headers.get('content-type'), /json/, r)
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/../src/server.mjs`)).status, 404)
    assert.equal((await fetch(`http://127.0.0.1:${port}/%2e%2e/src/server.mjs`)).status, 404)
    assert.equal((await fetch(`http://127.0.0.1:${port}/app.js/../../src/auth.mjs`)).status, 404)
  })
  test('settings: video folders are cleaned', () => {
    assert.deepEqual(normalizeConfig({ videoFolders: ['D:\\Phone videos', '', 5, '  C:\\x  '] }).videoFolders, ['D:\\Phone videos', 'C:\\x'])
    assert.deepEqual(normalizeConfig({}).videoFolders, [])
  })
})
