/**
 * Videos the laptop made (the graphics test now; edits and exports later). They live in one folder, `exports/`
 * (git-ignored). A phone names a file; the name must match a real file in that folder exactly, so it can never reach
 * anything else. `rangeOf` supports the "Range" header so a phone can play and seek without downloading everything first.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = /^\w[\w .()-]{0,99}\.(mp4|webm|mov|wav|mp3)$/i // starts with a letter or digit: no hidden files, no '..'
export const TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' }

export function createExports({ dir }) {
  const list = () => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return []
    }
    return entries
      .filter((e) => e.isFile() && NAME.test(e.name))
      .map((e) => {
        const st = statSync(join(dir, e.name))
        return { name: e.name, size: st.size, at: st.mtimeMs }
      })
      .sort((a, b) => b.at - a.at)
  }
  /** The path of an exported file, or null. Only a name that is exactly a file in the list is accepted. */
  const pathOf = (name) => (typeof name === 'string' && NAME.test(name) && !name.includes('..') && list().some((f) => f.name === name) ? join(dir, name) : null)
  const typeOf = (name) => TYPES[name.slice(name.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream'
  const remove = (name) => {
    const p = pathOf(name)
    if (!p) return false
    rmSync(p, { force: true })
    return !existsSync(p)
  }
  // which project a render belongs to: the file-name start of its renders -> the project id (kept in a small hidden file, so a renamed project keeps its exports)
  const metaFile = join(dir, '.projects.json')
  const readMeta = () => {
    try {
      return JSON.parse(readFileSync(metaFile, 'utf8'))
    } catch {
      return {}
    }
  }
  const claim = (prefix, project) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(metaFile, JSON.stringify({ ...readMeta(), [String(prefix)]: String(project) }))
  }
  /** The renders of one project: names starting with its current prefix, or with a prefix it claimed earlier. */
  const forProject = (project, prefix) => {
    const m = readMeta()
    const mine = new Set([prefix, ...Object.keys(m).filter((k) => m[k] === project)])
    return list().filter((f) => [...mine].some((p) => f.name.startsWith(p)))
  }
  /** Files that are not a project's render (the voice test, the graphics test). */
  const others = () => list().filter((f) => !/-reel/.test(f.name))
  return { list, pathOf, typeOf, remove, claim, forProject, others }
}

/** "bytes=START-END" / "bytes=START-" / "bytes=-SUFFIX" -> { start, end } (inclusive), 'bad' if impossible, null if no Range header. */
export function rangeOf(header, size) {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'bad'
  let start
  let end
  if (m[1] === '') {
    const n = Number(m[2])
    if (n === 0) return 'bad'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  return start <= end && start < size ? { start, end } : 'bad'
}
