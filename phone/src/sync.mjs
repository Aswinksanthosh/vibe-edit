/**
 * Sync from another laptop (your own, over Tailscale): copies what this laptop is MISSING (or has an older copy of) so projects,
 * reports and finished videos are on both. One way, run it from the laptop that should receive; run it on the other laptop too for two ways.
 * It never deletes anything and never replaces a newer file. Nothing goes through GitHub or any outside server.
 *
 * What is shared (each root is a fixed folder, names from a phone never become paths):
 *   raw       uploaded videos, their small info files, plans, screenshots, the project list (merged, not replaced)
 *   out       downloaded videos, transcripts and reports (downloaded reference videos only when asked)
 *   exports   finished videos
 *   projects  the original project video folders (only when asked)
 * A laptop is added once with its Vibe Edit address (the same kind of link a phone is paired with) and kept in the owner's own folder
 * (peers.json, never in GitHub). Only Tailscale addresses are accepted, so this program can never be made to call something else.
 */
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, statfsSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { classifyAddress } from './net.mjs'

export const ROOTS = ['raw', 'out', 'exports', 'projects']
const KEY = /^[A-Za-z0-9_-]{20,64}$/
const VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi|3gp)$/i
const SKIP_NAME = /(\.part|\.syncpart|\.tmp)$/i
const MAX_FILES = 60_000
const MAX_DEPTH = 6
const MAX_PEERS = 6
const SLACK_MS = 2000 // file times from two laptops are not compared more finely than this

/** A relative path from the other laptop, as segments, or null when it could point anywhere but inside its folder. */
export function safeSegments(rel) {
  const parts = String(rel ?? '').split('/')
  if (!parts.length || parts.length > MAX_DEPTH + 1) return null
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || p.length > 200 || /[\\:\u0000-\u001f<>"|?*]/.test(p)) return null
  }
  return parts
}

const tailscaleHost = (h) => classifyAddress(h) === 'tailscale' || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/i.test(h)

/** `roots`: { raw, out, exports, projects } folders. `projectsFile`: the project list inside raw. */
export function createSync({ roots: rawRoots, projectsFile, peersFile, fetchFn = globalThis.fetch, hostOk = tailscaleHost, onProjects = () => {}, now = Date.now, freeBytes = (d) => { try { const s = statfsSync(d); return s.bavail * s.bsize } catch { return Infinity } }, log = () => {} }) {
  const roots = Object.fromEntries(Object.entries(rawRoots).filter(([, v]) => v).map(([k, v]) => [k, resolve(v)]))

  // ---- the other laptops --------------------------------------------------------------------------------------------------
  const loadPeers = () => {
    try {
      const d = JSON.parse(readFileSync(peersFile, 'utf8'))
      return Array.isArray(d) ? d.filter((p) => p && /^[0-9a-f]{8}$/.test(p.id) && typeof p.origin === 'string' && KEY.test(p.key ?? '')) : []
    } catch {
      return []
    }
  }
  const savePeers = (list) => {
    mkdirSync(dirname(peersFile), { recursive: true })
    writeFileSync(peersFile, JSON.stringify(list, null, 2))
  }
  const publicPeer = (p) => ({ id: p.id, name: p.name, address: new URL(p.origin).host })

  const peers = {
    list: () => loadPeers().map(publicPeer),
    add(name, rawUrl) {
      let u
      try {
        u = new URL(String(rawUrl ?? '').trim())
      } catch {
        return { error: 'Paste the whole Vibe Edit link of the other laptop (it ends with ?k=...).' }
      }
      const port = Number(u.port || 80)
      const key = u.searchParams.get('k') ?? ''
      if (u.protocol !== 'http:' || !hostOk(u.hostname.replace(/^\[|\]$/g, '')) || !(port >= 1024 && port <= 65535)) return { error: 'That is not a Tailscale address of one of your laptops (it looks like 100.x.x.x:8802).' }
      if (!KEY.test(key)) return { error: 'That link has no pairing key (?k=...).' }
      const all = loadPeers()
      if (all.length >= MAX_PEERS) return { error: 'Too many laptops. Remove one first.' }
      const label = String(name ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20) || 'Laptop'
      const p = { id: randomBytes(4).toString('hex'), name: label, origin: `http://${u.host}`, key }
      savePeers([...all.filter((x) => x.origin !== p.origin), p])
      return { peer: publicPeer(p) }
    },
    remove(id) {
      const all = loadPeers()
      if (!all.some((p) => p.id === String(id))) return false
      savePeers(all.filter((p) => p.id !== String(id)))
      return true
    },
  }

  // ---- what this laptop offers --------------------------------------------------------------------------------------------
  function walk(root, dir, depth, out) {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP_NAME.test(e.name)) continue
      const full = join(dir, e.name)
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) walk(root, full, depth + 1, out)
      else if (e.isFile()) {
        if (root === 'raw' && depth === 0 && e.name === 'queue.json') continue
        try {
          const st = statSync(full)
          out.push({ root, path: full.slice(roots[root].length + 1).split(sep).join('/'), size: st.size, mtime: Math.round(st.mtimeMs) })
        } catch {
          // vanished while listing
        }
      }
    }
  }

  /** The files of the asked roots: [{ root, path, size, mtime }]. */
  function manifest(want = ROOTS) {
    const out = []
    for (const r of want) if (ROOTS.includes(r) && roots[r] && existsSync(roots[r])) walk(r, roots[r], 0, out)
    return out
  }

  /** The real file behind a root and a relative path, or null (unknown root, a path that leaves the folder, a link, not a file). */
  function fileOf(root, rel) {
    if (!ROOTS.includes(root) || !roots[root]) return null
    const parts = safeSegments(rel)
    if (!parts) return null
    const last = parts[parts.length - 1]
    if (last.startsWith('.') || SKIP_NAME.test(last) || (root === 'raw' && parts.length === 1 && last === 'queue.json')) return null // never offered, never served
    const full = join(roots[root], ...parts)
    try {
      if (lstatSync(full).isSymbolicLink() || !lstatSync(full).isFile()) return null
      const real = realpathSync(full)
      const base = realpathSync(roots[root])
      if (!real.startsWith(base + sep)) return null
      return { path: real, size: statSync(real).size, mtime: Math.round(statSync(real).mtimeMs) }
    } catch {
      return null
    }
  }

  // ---- taking what the other laptop has -----------------------------------------------------------------------------------
  let job = null
  let abort = null
  const idle = () => ({ running: false, phase: 'idle' })

  const status = () => (job ? { ...job, errors: job.errors.slice(0, 8) } : idle())

  /** The project list of the other laptop joined into ours: only projects we do not have (by id) are added; nothing of ours changes. */
  function mergeProjects(remoteText, peerName) {
    let remote
    try {
      remote = JSON.parse(remoteText)
    } catch {
      return 0
    }
    if (!Array.isArray(remote)) return 0
    let mine = []
    try {
      const d = JSON.parse(readFileSync(projectsFile, 'utf8'))
      mine = Array.isArray(d) ? d : []
    } catch {
      mine = []
    }
    const ids = new Set(mine.map((p) => p.id))
    const names = new Set(mine.map((p) => String(p.name).toLowerCase()))
    const folders = new Set(mine.map((p) => String(p.folder ?? p.name).toLowerCase()))
    let added = 0
    for (const p of remote) {
      if (!p || !/^[0-9a-f]{8}$/.test(p.id) || typeof p.name !== 'string' || ids.has(p.id)) continue
      if (!['vertical', 'horizontal', 'square'].includes(p.format)) continue
      let name = p.name.slice(0, 60)
      if (names.has(name.toLowerCase())) name = `${name.slice(0, 40)} (${peerName})`.slice(0, 60)
      if (names.has(name.toLowerCase())) continue
      let folder = String(p.folder ?? name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60) || name
      for (let i = 2; folders.has(folder.toLowerCase()); i++) folder = `${folder.slice(0, 54)} (${i})`
      mine.push({ id: p.id, name, format: p.format, folder, created: Number(p.created) || now() })
      ids.add(p.id)
      names.add(name.toLowerCase())
      folders.add(folder.toLowerCase())
      added++
    }
    if (added) writeFileSync(projectsFile, JSON.stringify(mine))
    return added
  }

  async function request(peer, path, init = {}) {
    return fetchFn(`${peer.origin}${path}`, { ...init, redirect: 'error', headers: { Authorization: `Bearer ${peer.key}`, ...(init.headers ?? {}) }, signal: abort?.signal })
  }

  async function download(peer, entry, dest, tick) {
    const part = `${dest}.syncpart`
    mkdirSync(dirname(dest), { recursive: true })
    let have = 0
    try {
      have = statSync(part).size
    } catch {
      have = 0
    }
    if (have > entry.size) have = 0
    const url = `/sync/file/${entry.root}/${entry.path.split('/').map(encodeURIComponent).join('/')}`
    const res = await request(peer, url, have ? { headers: { Range: `bytes=${have}-` } } : {})
    if (!(res.status === 200 || res.status === 206) || !res.body) throw new Error(`the other laptop answered ${res.status}`)
    const resumed = res.status === 206 && have > 0
    const counter = new Transform({ transform(chunk, _e, cb) { tick(chunk.length); cb(null, chunk) } })
    await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(part, { flags: resumed ? 'a' : 'w' }))
    if (statSync(part).size !== entry.size) throw new Error('the copy is not complete (the connection broke); run Sync again to continue')
    renameSync(part, dest)
    try {
      utimesSync(dest, new Date(), new Date(entry.mtime))
    } catch {
      // the time is only a help for the next comparison
    }
  }

  async function run(peer, opts) {
    const want = ['raw', 'out', 'exports', ...(opts.originals ? ['projects'] : [])]
    try {
      job.phase = 'listing'
      const res = await request(peer, '/api/sync/manifest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roots: want }) })
      if (res.status === 401) throw new Error('the other laptop did not accept this pairing (add it again with a new link)')
      if (!res.ok) throw new Error(`the other laptop answered ${res.status}`)
      const data = await res.json()
      const list = (Array.isArray(data.files) ? data.files : []).filter((f) => f && want.includes(f.root) && Number.isSafeInteger(f.size) && f.size >= 0 && Number.isFinite(f.mtime) && safeSegments(f.path))
      const todo = []
      let projectsText = null
      for (const f of list) {
        if (f.root === 'raw' && f.path === 'projects.json') {
          projectsText = f
          continue
        }
        if (f.root === 'out' && !opts.referenceVideos && VIDEO.test(f.path)) {
          job.skipped++
          continue
        }
        const dest = join(roots[f.root], ...f.path.split('/'))
        let local = null
        try {
          local = statSync(dest)
        } catch {
          local = null
        }
        if (!local) todo.push({ f, dest })
        else if (local.size === f.size) job.skipped++
        else if (f.mtime > local.mtimeMs + SLACK_MS) todo.push({ f, dest })
        else job.kept++
      }
      job.total = todo.length
      job.bytesTotal = todo.reduce((n, t) => n + t.f.size, 0)
      job.phase = 'copying'
      for (const { f, dest } of todo) {
        if (abort.signal.aborted) throw new Error('stopped')
        job.current = f.path.split('/').pop().slice(0, 80)
        if (freeBytes(roots[f.root]) < f.size * 1.05 + 50 * 1024 * 1024) throw new Error('not enough free space on this laptop')
        try {
          await download(peer, f, dest, (n) => (job.bytesDone += n))
          job.copied++
        } catch (err) {
          if (abort.signal.aborted) throw new Error('stopped')
          job.failed++
          job.errors.push(`${f.path}: ${String(err.message).slice(0, 120)}`)
        }
        job.done++
      }
      if (projectsText) {
        const r = await request(peer, `/sync/file/raw/projects.json`)
        if (r.ok) job.projectsAdded = mergeProjects(await r.text(), peer.name)
        onProjects()
      }
      job.phase = job.failed ? 'done-with-problems' : 'done'
    } catch (err) {
      job.phase = String(err.message) === 'stopped' ? 'stopped' : 'failed'
      job.message = String(err.message).slice(0, 200)
    }
    job.running = false
    job.finishedAt = now()
    log(`sync from ${peer.name}: ${job.phase}, ${job.copied} copied, ${job.skipped} already here, ${job.kept} kept (yours is newer), ${job.failed} failed\n`)
  }

  function start(peerId, opts = {}) {
    if (job?.running) return { error: 'A sync is already running.' }
    const peer = loadPeers().find((p) => p.id === String(peerId))
    if (!peer) return { error: 'Add the other laptop first.' }
    abort = new AbortController()
    job = { running: true, phase: 'starting', peer: peer.name, total: 0, done: 0, copied: 0, skipped: 0, kept: 0, failed: 0, bytesTotal: 0, bytesDone: 0, projectsAdded: 0, current: '', errors: [], message: '', startedAt: now() }
    run(peer, { originals: opts.originals === true, referenceVideos: opts.referenceVideos === true })
    return { started: true }
  }
  const stop = () => {
    if (!job?.running) return false
    abort?.abort()
    return true
  }

  return { peers, manifest, fileOf, start, stop, status }
}
