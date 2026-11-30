/**
 * Projects: a name and a video shape. A project does not move any file: each uploaded video records which project it
 * belongs to (see uploads.mjs), so "moving" a video is just changing that label. Videos with no project are "Unsorted".
 * The shape is chosen every time a project is created.
 */

import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

export const FORMATS = { vertical: '9:16 vertical', horizontal: '16:9 horizontal', square: '1:1 square' }
const MAX_PROJECTS = 100
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/** A folder name for a project that is safe on Windows: no path characters, no reserved names, no trailing dots/spaces. */
export function safeFolder(name) {
  let f = String(name ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 60).trim()
  if (!f || /^\.+$/.test(f)) f = 'project'
  if (RESERVED.test(f)) f = `${f}_`
  return f
}

export function createProjects({ file, now = Date.now }) {
  const load = () => {
    try {
      const d = JSON.parse(readFileSync(file, 'utf8'))
      return Array.isArray(d) ? d.filter((p) => p && /^[0-9a-f]{8}$/.test(p.id) && typeof p.name === 'string') : []
    } catch {
      return []
    }
  }
  const save = (list) => writeFileSync(file, JSON.stringify(list))
  const clean = (name) => String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)

  // Older projects (made before folders existed) get the folder their name would have had.
  const withFolder = (p) => ({ ...p, folder: p.folder || safeFolder(p.name) })
  const list = () => load().sort((a, b) => b.created - a.created).map(withFolder)
  const get = (id) => {
    const p = load().find((x) => x.id === String(id))
    return p ? withFolder(p) : null
  }

  function create(name, format) {
    const n = clean(name)
    if (!n) return { error: 'Give the project a name.' }
    if (!Object.hasOwn(FORMATS, format)) return { error: 'Choose a shape: vertical, horizontal or square.' }
    const all = load()
    if (all.length >= MAX_PROJECTS) return { error: 'Too many projects. Delete one first.' }
    if (all.some((p) => p.name.toLowerCase() === n.toLowerCase())) return { error: 'A project with that name already exists.' }
    // Each project has its own folder on the laptop; no two projects share one (compared without regard to capital letters).
    const taken = new Set(all.map((x) => (x.folder || safeFolder(x.name)).toLowerCase()))
    let folder = safeFolder(n)
    for (let i = 2; taken.has(folder.toLowerCase()); i++) folder = `${safeFolder(n).slice(0, 54)} (${i})`
    const p = { id: randomBytes(4).toString('hex'), name: n, format, folder, created: now() }
    save([...all, p])
    return { project: withFolder(p) }
  }

  function rename(id, name) {
    const n = clean(name)
    if (!n) return { error: 'Give the project a name.' }
    const all = load()
    const p = all.find((x) => x.id === String(id))
    if (!p) return { error: 'Unknown project.' }
    if (all.some((x) => x.id !== p.id && x.name.toLowerCase() === n.toLowerCase())) return { error: 'A project with that name already exists.' }
    p.name = n
    p.folder = p.folder || safeFolder(p.name) // the folder stays as it was: files may be in it
    save(all)
    return { project: withFolder(p) }
  }

  function remove(id) {
    const all = load()
    if (!all.some((p) => p.id === String(id))) return false
    save(all.filter((p) => p.id !== String(id)))
    return true
  }

  return { list, get, create, rename, remove }
}
