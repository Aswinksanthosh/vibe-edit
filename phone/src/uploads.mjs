/**
 * Videos uploaded from the phone. They arrive in chunks (8 MB), each at an exact offset, so a dropped mobile connection
 * resumes where it stopped instead of starting again. Everything stays on the laptop in one folder (git-ignored).
 * Names from the phone are only ever DISPLAY text: the stored file is `<random id><extension>`, the extension must be
 * a known video type, and the phone refers to a file only by its id (12 hex characters).
 */

import { randomBytes } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs'
import { appendFile, copyFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

export const EXTS = ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.3gp', '.avi']
export const CHUNK = 8 * 1024 * 1024
export const MAX_CHUNK = 16 * 1024 * 1024
const ID = /^[0-9a-f]{12}$/
const STALE_MS = 7 * 24 * 3_600_000

/** Splits a name from the phone into a safe display stem and a lower-case extension ('' if the name has none). */
export function cleanName(name) {
  const base = String(name ?? '').split(/[\\/]/).pop()
  const ext = extname(base).toLowerCase()
  const stem = base.slice(0, base.length - ext.length).replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'video'
  return { stem, ext }
}

const defaultFree = (dir) => {
  try {
    const s = statfsSync(dir)
    return s.bavail * s.bsize
  } catch {
    return Infinity
  }
}

export function createUploads({ dir, maxBytes = 4 * 1024 ** 3, chunk = CHUNK, now = Date.now, freeBytes = defaultFree, link = linkSync }) {
  const busy = new Set()
  mkdirSync(dir, { recursive: true })
  const metaFile = (id) => join(dir, `${id}.json`)
  const partFile = (id) => join(dir, `${id}.part`)
  const finalFile = (m) => join(dir, `${m.id}${m.ext}`)
  const read = (id) => {
    if (!ID.test(String(id))) return null
    try {
      return JSON.parse(readFileSync(metaFile(id), 'utf8'))
    } catch {
      return null
    }
  }
  const write = (m) => writeFileSync(metaFile(m.id), JSON.stringify(m))
  const all = () => readdirSync(dir).filter((f) => /^[0-9a-f]{12}\.json$/.test(f)).map((f) => read(f.slice(0, 12))).filter(Boolean)

  function start(name, size, project = '') {
    const { stem, ext } = cleanName(name)
    if (!EXTS.includes(ext)) return { error: `Only these video types: ${EXTS.join(' ')}.` }
    const n = Number(size)
    if (!Number.isSafeInteger(n) || n <= 0) return { error: 'The file looks empty.' }
    if (n > maxBytes) return { error: `That file is bigger than the limit (${Math.round(maxBytes / 1024 ** 3)} GB).` }
    const same = all().find((m) => m.status === 'partial' && m.name === `${stem}${ext}` && m.size === n && (m.project ?? '') === project)
    if (same) return { id: same.id, received: same.received, chunk, resumed: true }
    if (freeBytes(dir) < n * 1.05) return { error: 'Not enough free space on the laptop for that file.' }
    if (all().filter((m) => m.status === 'partial').length >= 5) return { error: 'Too many unfinished uploads. Delete some first.' }
    const m = { id: randomBytes(6).toString('hex'), name: `${stem}${ext}`, stem, ext, size: n, received: 0, status: 'partial', created: now(), project, source: 'phone' }
    writeFileSync(partFile(m.id), '')
    write(m)
    return { id: m.id, received: 0, chunk }
  }

  async function put(id, offset, buf) {
    const m = read(id)
    if (!m || m.status !== 'partial') return { status: 404, error: 'Unknown or finished upload.' }
    if (busy.has(m.id)) return { status: 409, error: 'Another piece is still arriving.', received: m.received }
    busy.add(m.id)
    try {
      if (offset !== m.received) return { status: 409, error: 'Out of step.', received: m.received }
      if (!buf.length || buf.length > MAX_CHUNK) return { status: 400, error: 'Bad piece size.', received: m.received }
      if (m.received + buf.length > m.size) return { status: 413, error: 'More data than the file size you announced.', received: m.received }
      await appendFile(partFile(m.id), buf)
      m.received += buf.length
      if (m.received === m.size) {
        renameSync(partFile(m.id), finalFile(m))
        m.status = 'done'
      }
      write(m)
      return { status: 200, received: m.received, done: m.status === 'done' }
    } finally {
      busy.delete(m.id)
    }
  }

  const status = (id) => {
    const m = read(id)
    return m ? { id: m.id, name: m.name, size: m.size, received: m.received, status: m.status } : null
  }
  const list = (project) => all().filter((m) => project === undefined || (m.project ?? '') === project).sort((a, b) => b.created - a.created).map((m) => ({ id: m.id, name: m.name, size: m.size, received: m.received, status: m.status, at: m.created, project: m.project ?? '', source: m.source ?? 'phone', origin: m.origin ?? '', report: m.report ?? '' }))
  const pathOf = (id) => {
    const m = read(id)
    return m && m.status === 'done' && existsSync(finalFile(m)) ? finalFile(m) : null
  }
  const titleOf = (id) => read(id)?.stem ?? ''

  function remove(id) {
    const m = read(id)
    if (!m || busy.has(m.id)) return false
    rmSync(partFile(m.id), { force: true })
    rmSync(finalFile(m), { force: true })
    rmSync(metaFile(m.id), { force: true })
    return true
  }

  /** Moves videos to another project ('' = Unsorted). Only a label changes; no file moves. */
  function assign(ids, project) {
    let n = 0
    for (const id of ids) {
      const m = read(id)
      if (m) {
        m.project = project
        write(m)
        n++
      }
    }
    return n
  }

  const removeMany = (ids) => ids.filter((id) => remove(id)).length

  /** Remembers which report belongs to a video (so the project text can find it). */
  function setReport(id, reportId) {
    const m = read(id)
    if (!m || !/^[0-9a-f]{8}$/.test(String(reportId))) return false
    m.report = reportId
    write(m)
    return true
  }

  /** Adds a video that is already on the laptop. It is linked (no extra disk space) or, if that is not possible, copied.
   *  The original is never touched: deleting the project's video later removes only this link/copy. */
  async function addFromLaptop(src, name, project, origin = '') {
    const { stem, ext } = cleanName(name)
    if (!EXTS.includes(ext)) return { error: 'Not a video type.' }
    let size
    try {
      size = statSync(src).size
    } catch {
      return { error: 'That file is gone.' }
    }
    if (size <= 0 || size > maxBytes) return { error: size <= 0 ? 'The file is empty.' : `That file is bigger than the limit (${Math.round(maxBytes / 1024 ** 3)} GB).` }
    const m = { id: randomBytes(6).toString('hex'), name: `${stem}${ext}`, stem, ext, size, received: size, status: 'done', created: now(), project, source: 'laptop', origin }
    try {
      link(src, finalFile(m))
    } catch {
      if (freeBytes(dir) < size * 1.05) return { error: 'Not enough free space on the laptop to copy that file.' }
      try {
        await copyFile(src, finalFile(m))
      } catch (e) {
        rmSync(finalFile(m), { force: true })
        return { error: `Could not copy: ${String(e.message).slice(0, 120)}` }
      }
    }
    write(m)
    return { id: m.id }
  }

  /** Unfinished uploads nobody continued for a week are removed. */
  function cleanup() {
    for (const m of all()) if (m.status === 'partial' && now() - m.created > STALE_MS) remove(m.id)
  }

  return { start, put, status, list, pathOf, titleOf, remove, removeMany, setReport, assign, addFromLaptop, cleanup, bytesOnDisk: (id) => (existsSync(partFile(id)) ? statSync(partFile(id)).size : 0) }
}
