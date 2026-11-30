/**
 * Projects: a name and a video shape. A project does not move any file: each uploaded video records which project it
 * belongs to (see uploads.mjs), so "moving" a video is just changing that label. Videos with no project are "Unsorted".
 * The shape is chosen every time a project is created.
 */

import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

export const FORMATS = { vertical: '9:16 vertical', horizontal: '16:9 horizontal', square: '1:1 square' }
const MAX_PROJECTS = 100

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

  const list = () => load().sort((a, b) => b.created - a.created)
  const get = (id) => load().find((p) => p.id === String(id)) ?? null

  function create(name, format) {
    const n = clean(name)
    if (!n) return { error: 'Give the project a name.' }
    if (!Object.hasOwn(FORMATS, format)) return { error: 'Choose a shape: vertical, horizontal or square.' }
    const all = load()
    if (all.length >= MAX_PROJECTS) return { error: 'Too many projects. Delete one first.' }
    if (all.some((p) => p.name.toLowerCase() === n.toLowerCase())) return { error: 'A project with that name already exists.' }
    const p = { id: randomBytes(4).toString('hex'), name: n, format, created: now() }
    save([...all, p])
    return { project: p }
  }

  function rename(id, name) {
    const n = clean(name)
    if (!n) return { error: 'Give the project a name.' }
    const all = load()
    const p = all.find((x) => x.id === String(id))
    if (!p) return { error: 'Unknown project.' }
    if (all.some((x) => x.id !== p.id && x.name.toLowerCase() === n.toLowerCase())) return { error: 'A project with that name already exists.' }
    p.name = n
    save(all)
    return { project: p }
  }

  function remove(id) {
    const all = load()
    if (!all.some((p) => p.id === String(id))) return false
    save(all.filter((p) => p.id !== String(id)))
    return true
  }

  return { list, get, create, rename, remove }
}
