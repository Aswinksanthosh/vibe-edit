/**
 * Screenshots from the phone (for the side of a landscape video). One request per picture, at most 12 MB; the stored file
 * is `<random id><extension>` with a small `<id>.json` next to it (display name, project, time). The type is checked by the
 * file's first bytes, not by its name, and a phone refers to a picture only by its id. Plans name them "Shot 1", "Shot 2"...
 * (the order they were added in a project).
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const MAX_SHOT = 12 * 1024 * 1024
const ID = /^[0-9a-f]{12}$/

/** '.png' | '.jpg' | '.webp' from the first bytes, or '' when it is none of them. */
export function imageType(buf) {
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png'
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg'
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp'
  return ''
}

const cleanTitle = (name) => String(name ?? '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'screenshot'

export function createShots({ dir, now = Date.now }) {
  mkdirSync(dir, { recursive: true })
  const metaOf = (id) => {
    try {
      return JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'))
    } catch {
      return null
    }
  }
  const all = () =>
    readdirSync(dir)
      .filter((f) => /^[0-9a-f]{12}\.json$/.test(f))
      .map((f) => metaOf(f.slice(0, 12)))
      .filter((m) => m && existsSync(join(dir, `${m.id}${m.ext}`)))
      .sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))

  let lastCreated = all().reduce((m, s) => Math.max(m, s.created), 0)

  function add(buf, name, project = '', src = '') {
    if (!Buffer.isBuffer(buf) || !buf.length) return { error: 'That picture is empty.' }
    if (buf.length > MAX_SHOT) return { error: 'That picture is too big (the most is 12 MB).' }
    const ext = imageType(buf)
    if (!ext) return { error: 'Only PNG, JPG or WEBP pictures.' }
    const id = randomBytes(6).toString('hex')
    writeFileSync(join(dir, `${id}${ext}`), buf)
    const created = Math.max(now(), lastCreated + 1) // pictures added within the same millisecond (a whole zip) still get their order
    lastCreated = created
    const m = { id, ext, name: cleanTitle(name), project: String(project ?? ''), created, size: buf.length, ...(src ? { src: String(src).slice(0, 300) } : {}) }
    writeFileSync(join(dir, `${id}.json`), JSON.stringify(m))
    return { id }
  }
  /** The project's pictures in the order they were added, each with the number a plan uses ("Shot 1"). */
  const list = (project) => all().filter((m) => m.project === String(project ?? '')).map((m, i) => ({ id: m.id, number: i + 1, name: m.name, size: m.size, at: m.created }))
  const pathOf = (id) => {
    if (!ID.test(String(id))) return ''
    const m = metaOf(id)
    return m && existsSync(join(dir, `${id}${m.ext}`)) ? join(dir, `${id}${m.ext}`) : ''
  }
  function remove(id) {
    const f = pathOf(id)
    if (!f) return false
    rmSync(f, { force: true })
    rmSync(join(dir, `${id}.json`), { force: true })
    return true
  }
  /** The picture of this project that came from this link earlier (so a plan can be used again without downloading twice). */
  const findBySrc = (project, src) => all().find((m) => m.project === String(project ?? '') && m.src === src)?.id ?? null
  return { add, list, pathOf, remove, findBySrc }
}
