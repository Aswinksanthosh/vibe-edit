import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { createLibrary } from '../src/library.mjs'
import { FORMATS, createProjects, safeFolder } from '../src/projects.mjs'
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

describe('project folders', () => {
  test('a project name becomes a safe Windows folder name', () => {
    assert.equal(safeFolder('Phantom Blade reel'), 'Phantom Blade reel')
    assert.equal(safeFolder('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij')
    assert.equal(safeFolder('../../Windows'), 'Windows')
    assert.equal(safeFolder('...'), 'project')
    assert.equal(safeFolder('   '), 'project')
    assert.equal(safeFolder('name. . '), 'name')
    for (const r of ['CON', 'nul', 'COM1', 'lpt9', 'Aux.txt']) assert.match(safeFolder(r), /_$/, r)
    assert.equal(safeFolder('x'.repeat(200)).length, 60)
    assert.equal(safeFolder('\u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02 video'), '\u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02 video')
    for (const evil of ['..', '../x', 'a\\..\\b', '/etc', 'C:\\x']) assert.ok(!/[\\/:]/.test(safeFolder(evil)) && safeFolder(evil) !== '..', evil)
  })
  test('every project gets its own folder; names that look the same get different folders; renaming keeps the folder', () => {
    const p = createProjects({ file: join(tmp(), 'p.json') })
    const a = p.create('My Reel', 'vertical').project
    const b = p.create('My: Reel', 'vertical').project // same folder name once made safe
    const c = p.create('my reel?', 'square').project
    assert.deepEqual([a.folder, b.folder, c.folder], ['My Reel', 'My Reel (2)', 'my reel (3)'])
    assert.equal(p.rename(a.id, 'Totally new').project.folder, 'My Reel', 'files may be in it, so it stays')
    assert.equal(p.get(a.id).folder, 'My Reel')
  })
  test('a project made before folders existed gets the folder its name would have had', () => {
    const file = join(tmp(), 'p.json')
    writeFileSync(file, JSON.stringify([{ id: 'abcdef12', name: 'Old one', format: 'vertical', created: 1 }]))
    assert.equal(createProjects({ file }).get('abcdef12').folder, 'Old one')
  })
})

describe('project folder library', () => {
  test('lists only the videos inside that project\'s folder (one level of sub-folders), with no paths', () => {
    const base = join(tmp(), 'Projects')
    const mine = join(base, 'Reel')
    mkdirSync(join(mine, 'from-usb', 'deep'), { recursive: true })
    mkdirSync(join(mine, '.hidden'))
    mkdirSync(join(base, 'Other project'))
    put(join(mine, 'a.mp4'))
    put(join(mine, 'from-usb', 'b.MOV'))
    put(join(mine, 'from-usb', 'deep', 'too-deep.mp4'))
    put(join(mine, 'notes.txt'))
    put(join(mine, 'empty.mp4'), 0)
    put(join(mine, '.secret.mp4'))
    put(join(mine, '.hidden', 'x.mp4'))
    put(join(base, 'Other project', 'other.mp4'))
    put(join(base, 'loose.mp4'))
    mkdirSync(join(mine, 'folder.mp4'))
    symlinkSync(join(base, 'loose.mp4'), join(mine, 'link.mp4'))
    const lib = createLibrary({ base })
    const files = lib.list('Reel')
    assert.deepEqual(files.map((f) => f.name).sort(), ['a.mp4', 'b.MOV'])
    assert.ok(files.every((f) => /^[0-9a-f]{12}$/.test(f.id) && f.size === 1000 && !('path' in f)))
    assert.ok(!JSON.stringify(files).includes(base), 'no path leaks')
    assert.deepEqual(lib.list('Other project').map((f) => f.name), ['other.mp4'], 'each project sees only its own folder')
    assert.deepEqual(lib.list('Nothing here'), [])
  })
  test('an id works only for the project whose folder holds the file', () => {
    const base = join(tmp(), 'Projects')
    mkdirSync(join(base, 'A'), { recursive: true })
    mkdirSync(join(base, 'B'))
    put(join(base, 'A', 'a.mp4'))
    const lib = createLibrary({ base })
    const id = lib.list('A')[0].id
    assert.equal(lib.pathOf('A', id).path, join(base, 'A', 'a.mp4'))
    assert.equal(lib.pathOf('B', id), null, 'not another project')
    for (const bad of ['../x', '/etc/passwd', 'zzzzzzzzzzzz', '', undefined]) assert.equal(lib.pathOf('A', bad), null, String(bad))
  })
  test('ensure creates the folder; extra folders from the settings are offered too', () => {
    const root = tmp()
    const lib = createLibrary({ base: join(root, 'Projects'), extra: [join(root, 'Phone videos')] })
    assert.equal(lib.ensure('New one'), true)
    assert.ok(statSync(join(root, 'Projects', 'New one')).isDirectory())
    mkdirSync(join(root, 'Phone videos'))
    put(join(root, 'Phone videos', 'x.mp4'))
    assert.deepEqual(lib.list('New one').map((f) => [f.name, f.folder]), [['x.mp4', 'Phone videos']])
    assert.deepEqual(lib.extraFolders(), ['Phone videos'])
    assert.ok(lib.where('New one').endsWith('New one'))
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
    const r = await u.addFromLaptop(orig, 'Trip.mp4', 'aaaaaaaa', 'abababababab')
    assert.match(r.id, /^[0-9a-f]{12}$/)
    assert.equal(u.list('aaaaaaaa')[0].origin, 'abababababab')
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
  let server, port, key, base, projectsDir
  before(async () => {
    base = tmp()
    projectsDir = join(base, 'Projects')
    writeFileSync(join(base, 'vibe.py'), '')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    const uploads = createUploads({ dir: join(base, 'raw'), chunk: 5 })
    server = createApp({
      config: normalizeConfig({ allow: ['loopback'] }), auth, uploads,
      projects: createProjects({ file: join(base, 'raw', 'projects.json') }), library: createLibrary({ base: projectsDir }),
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
  test('the whole flow: create a project (its folder appears), copy videos in, add them, upload one from the phone, move, delete', async () => {
    assert.equal((await api('/api/projects/create', { name: '', format: 'vertical' })).status, 400)
    assert.equal((await api('/api/projects/create', { name: 'X', format: 'weird' })).status, 400)
    const { project } = await json('/api/projects/create', { name: 'Project one', format: 'vertical' })
    const two = (await json('/api/projects/create', { name: 'Project two', format: 'square' })).project
    assert.ok(statSync(join(projectsDir, 'Project one')).isDirectory(), 'the folder to copy videos into exists')
    let list = await json('/api/projects/list')
    assert.deepEqual(list.projects.map((p) => [p.name, p.count]).sort(), [['Project one', 0], ['Project two', 0]])
    assert.equal(list.unsorted, 0)

    // the owner copies videos into the project's folder (over USB), plus one into another project's folder
    put(join(projectsDir, 'Project one', 'quickshare1.mp4'), 3000)
    put(join(projectsDir, 'Project one', 'quickshare2.mov'), 4000)
    put(join(projectsDir, 'Project two', 'not-mine.mp4'), 100)
    const lib = await json('/api/library/list', { project: project.id })
    assert.equal(lib.where, join(projectsDir, 'Project one'))
    assert.deepEqual(lib.files.map((f) => f.name).sort(), ['quickshare1.mp4', 'quickshare2.mov'], 'only this project\'s folder')
    assert.ok(lib.files.every((f) => f.added === false && !('path' in f)))
    const add = await json('/api/library/add', { ids: lib.files.map((f) => f.id), project: project.id })
    assert.deepEqual([add.added, add.failed], [2, []])
    assert.ok((await json('/api/library/list', { project: project.id })).files.every((f) => f.added === true), 'added ones are marked')
    const again = await json('/api/library/add', { ids: [lib.files[0].id], project: project.id })
    assert.equal(again.added, 0)
    assert.match(again.failed[0].message, /Already in this project/)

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
    // deleting a project keeps its videos as Unsorted, and never touches the files in its folder
    const del = await json('/api/projects/delete', { id: two.id })
    assert.equal(del.moved, 2)
    assert.ok(statSync(join(projectsDir, 'Project two', 'not-mine.mp4')).isFile())
    list = await json('/api/projects/list')
    assert.equal(list.unsorted, 2)
    assert.equal(list.projects.length, 1)
    assert.equal((await api('/api/projects/delete', { id: two.id })).status, 404)
    assert.ok(statSync(join(projectsDir, 'Project one', 'quickshare1.mp4')).isFile(), 'originals are never deleted')
  })
  test('after the projects were copied to another laptop (other paths), the same videos are still marked as added', async () => {
    const { project } = await json('/api/projects/create', { name: 'Moved over', format: 'vertical' })
    put(join(projectsDir, 'Moved over', 'a.mp4'), 1234)
    const lib = await json('/api/library/list', { project: project.id })
    assert.equal((await json('/api/library/add', { ids: lib.files.map((f) => f.id), project: project.id })).added, 1)
    // the new laptop has other file ids (other folders): pretend by rewriting the remembered origin of the copied videos
    const raw = join(dirname(projectsDir), 'raw')
    for (const f of readdirSync(raw).filter((n) => /^[0-9a-f]{12}\.json$/.test(n))) {
      const m = JSON.parse(readFileSync(join(raw, f), 'utf8'))
      if (m.project === project.id) writeFileSync(join(raw, f), JSON.stringify({ ...m, origin: 'old-laptop-id' }))
    }
    const after = await json('/api/library/list', { project: project.id })
    assert.equal(after.files[0].added, true, 'same name and size: already added')
    const again = await json('/api/library/add', { ids: [after.files[0].id], project: project.id })
    assert.equal(again.added, 0)
    assert.match(again.failed[0].message, /Already in this project/)
    put(join(projectsDir, 'Moved over', 'b.mp4'), 99)
    assert.deepEqual((await json('/api/library/list', { project: project.id })).files.map((f) => [f.name, f.added]).sort(), [['a.mp4', true], ['b.mp4', false]])
  })
  test('the library needs a real project, and a file id from another project\'s folder cannot be added', async () => {
    assert.equal((await api('/api/library/list', {})).status, 400)
    assert.equal((await api('/api/library/list', { project: '' })).status, 400, 'Unsorted has no folder')
    assert.equal((await api('/api/library/list', { project: 'deadbeef' })).status, 400)
    const a = (await json('/api/projects/create', { name: 'Folder A', format: 'vertical' })).project
    const b = (await json('/api/projects/create', { name: 'Folder B', format: 'vertical' })).project
    put(join(projectsDir, 'Folder A', 'only-in-a.mp4'), 500)
    const id = (await json('/api/library/list', { project: a.id })).files[0].id
    const r = await json('/api/library/add', { ids: [id], project: b.id })
    assert.equal(r.added, 0)
    assert.match(r.failed[0].message, /no longer there/)
  })
  test('unknown projects and bad id lists are refused', async () => {
    assert.equal((await api('/api/upload/start', { name: 'a.mp4', size: 5, project: 'deadbeef' })).status, 400)
    assert.equal((await api('/api/upload/list', { project: 'deadbeef' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: [], project: '' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: ['../x'], project: '' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: ['a'.repeat(12)], project: 'deadbeef' })).status, 400)
    assert.equal((await api('/api/upload/assign', { ids: 'abc', project: '' })).status, 400)
    assert.equal((await api('/api/upload/delete-many', { ids: new Array(250).fill('a'.repeat(12)) })).status, 400)
    const pj = (await json('/api/projects/create', { name: 'Ids test', format: 'square' })).project
    assert.equal((await api('/api/library/add', { ids: ['../../etc/passwd'], project: pj.id })).status, 400)
    assert.equal((await api('/api/library/add', { ids: [], project: pj.id })).status, 400)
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
  test('settings: extra video folders and the projects folder are cleaned', () => {
    assert.deepEqual(normalizeConfig({ videoFolders: ['D:\\Phone videos', '', 5, '  C:\\x  '] }).videoFolders, ['D:\\Phone videos', 'C:\\x'])
    assert.deepEqual(normalizeConfig({}).videoFolders, [], 'no extra folders by default')
    assert.equal(normalizeConfig({ projectsFolder: ' D:\\Edits ' }).projectsFolder, 'D:\\Edits')
    assert.equal(normalizeConfig({ projectsFolder: 5 }).projectsFolder, '')
  })
})
