/**
 * A tiny, careful ZIP reader (no packages). It exists so the owner can download ONE zip of pictures from the chat and add all
 * of them at once. It only reads: names are for display and never used as paths; folders, encrypted and unsupported entries are
 * skipped; every entry is inflated with a hard size cap (a zip bomb cannot grow past it), and the total is capped too.
 */
import { inflateRawSync } from 'node:zlib'

export const MAX_ZIP = 60 * 1024 * 1024
const EOCD = 0x06054b50
const CEN = 0x02014b50
const LOC = 0x04034b50

export function isZip(buf) {
  return Buffer.isBuffer(buf) && buf.length > 22 && buf.readUInt32LE(0) === LOC
}

/** [{ name, data }] for the readable files of the zip, in the order of its listing. Throws an Error with a plain message when the file is not a usable zip. */
export function readZip(buf, { maxFiles = 60, maxEntry = 12 * 1024 * 1024, maxTotal = 120 * 1024 * 1024 } = {}) {
  if (!isZip(buf)) throw new Error('That is not a zip file.')
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('That zip is damaged.')
  const count = buf.readUInt16LE(eocd + 10)
  let at = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || at === 0xffffffff) throw new Error('That zip is too big or in a format I cannot read.')
  const out = []
  let total = 0
  for (let n = 0; n < count && out.length < maxFiles; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CEN) throw new Error('That zip is damaged.')
    const flags = buf.readUInt16LE(at + 8)
    const method = buf.readUInt16LE(at + 10)
    const csize = buf.readUInt32LE(at + 20)
    const usize = buf.readUInt32LE(at + 24)
    const nlen = buf.readUInt16LE(at + 28)
    const xlen = buf.readUInt16LE(at + 30)
    const clen = buf.readUInt16LE(at + 32)
    const loc = buf.readUInt32LE(at + 42)
    const name = buf.subarray(at + 46, at + 46 + nlen).toString((flags & 0x800) ? 'utf8' : 'latin1')
    at += 46 + nlen + xlen + clen
    const leaf = name.split(/[\\/]/).pop()
    if (!leaf || name.endsWith('/') || name.startsWith('__MACOSX/') || leaf.startsWith('.')) continue // folders, Mac leftovers, hidden files
    if ((flags & 1) || (method !== 0 && method !== 8) || usize > maxEntry) continue // encrypted, odd compression, or too big
    if (loc + 30 > buf.length || buf.readUInt32LE(loc) !== LOC) throw new Error('That zip is damaged.')
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28)
    if (start + csize > buf.length) throw new Error('That zip is damaged.')
    const raw = buf.subarray(start, start + csize)
    let data
    try {
      data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: maxEntry + 1 })
    } catch {
      continue
    }
    if (data.length > maxEntry) continue
    total += data.length
    if (total > maxTotal) throw new Error('That zip holds too much.')
    out.push({ name: leaf, data })
  }
  return out
}
