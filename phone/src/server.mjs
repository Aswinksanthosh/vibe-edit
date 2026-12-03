/**
 * The Vibe Edit phone page and its small API. A request must come from an allowed network (this PC, Tailscale)
 * AND carry a paired phone's key in the Authorization header.
 *
 *   GET  /, /app.js, /app.css, icons, /health, /manifest.webmanifest?k=KEY
 *   POST /api/state                  earlier reports + whether a video is being analysed right now
 *   POST /api/analyze { url, lang }  start analysing a link (one at a time)
 *   POST /api/job     { id }         progress / result of a job
 *   POST /api/report  { id }         an earlier report
 *   POST /api/upload/start { name, size }   begin (or resume) an upload; pieces go to POST /upload/piece?id=&offset=
 *   POST /api/upload/status|list|delete     manage uploaded videos
 *   POST /api/analyze-file { id, lang }     analyse an uploaded video
 *   POST /api/stop    { id }         stop the running video
 *   POST /api/delete  { id }         delete one earlier report
 *   POST /api/clear                  delete all earlier reports
 */

import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createReadStream } from 'node:fs'
import { isAllowedAddress } from './net.mjs'
import { rangeOf } from './exports.mjs'
import { FORMATS } from './projects.mjs'
import { buildBrief, cleanReport, reportKey } from './brief.mjs'
import { iconText, makeIcon } from './icon.mjs'
import { readLaptop } from './laptop.mjs'
import { themeCss } from './themes.mjs'
import { MAX_ZIP, readZip } from './zip.mjs'
import { MAX_URLS, downloadShot, shotLinks } from './fetchshot.mjs'
import { OWN_VOICE, VOICES, VOICE_LABELS, parsePlan, slug } from './plan.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const ID12 = /^[0-9a-f]{12}$/
const ids12 = (v, max) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every((x) => typeof x === 'string' && ID12.test(x))

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' }
/** Every page file is served by its exact name, taken from the folder at startup (so a new script cannot be forgotten, and no other path works). */
function pageFiles() {
  const out = {}
  for (const name of readdirSync(WEB)) {
    const type = TYPES[extname(name).toLowerCase()]
    if (!type || !/^[\w.-]+$/.test(name)) continue
    out[name === 'index.html' ? '/' : `/${name}`] = { body: readFileSync(join(WEB, name)), type }
  }
  return out
}
// Vibe Edit may be shown INSIDE the Vibe Hub page of the same laptop (its top menu), and nowhere else: only the hub's port is allowed as the frame's parent.
export const cspFor = (hubPort) => `default-src 'self'; img-src 'self' data:; frame-ancestors http://*:${Number(hubPort) || 8800}`
const HEADERS = {
  'Content-Security-Policy': cspFor(8800),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}
const MAX_BODY = 4096
const MAX_PLAN_BODY = 65536 // a pasted plan (up to 30 parts) is bigger than other requests
const MAX_PIECE = 16 * 1024 * 1024 + 1024
const zipOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, ...HEADERS, ...(res.vibeCsp ? { 'Content-Security-Policy': res.vibeCsp } : {}) })
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
}

/** The raw bytes of one upload piece (needs a Content-Length so a cut connection can never leave half a piece). */
function readPiece(req, max = MAX_PIECE) {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'])
    if (!Number.isInteger(len) || len <= 0 || len > max) return reject(new Error('Bad piece size.'))
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > len) {
        reject(new Error('Bad piece size.'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => (size === len ? resolve(Buffer.concat(chunks)) : reject(new Error('The piece was cut short.'))))
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('The piece was cut short.')))
  })
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error('Too much data.'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch {
        reject(new Error('Bad request.'))
      }
    })
    req.on('error', reject)
  })
}

export function createApp({ fetchPic = fetch, config, auth, vibe, laptop = readLaptop, sync = null, invite = null, shots = null, uploads = null, exports = null, projects = null, library = null, queue = null, uploadsDir = '', log = () => {} }) {
  const files = pageFiles()
  /** The saved report of an uploaded video: the id remembered when it was analysed, or (for older ones) the id its file would have. */
  function reportIdFor(u) {
    if (u.report && vibe.hasReport(u.report)) return u.report
    const path = uploads.pathOf(u.id)
    if (!path) return ''
    try {
      const k = reportKey(path)
      return vibe.hasReport(k) ? k : ''
    } catch {
      return ''
    }
  }

  return createServer(async (req, res) => {
    try {
      if (!isAllowedAddress(req.socket.remoteAddress, config.allow)) return send(res, 403, { error: 'Not allowed from this network.' })
      const url = new URL(req.url ?? '/', 'http://x')
      const ip = req.socket.remoteAddress ?? ''
      res.vibeCsp = cspFor(laptop().hubPort)
      if (req.method === 'GET') {
        if (url.pathname === '/health') return send(res, 200, 'ok', 'text/plain')
        if (url.pathname === '/theme.css') return send(res, 200, themeCss(laptop().theme), 'text/css; charset=utf-8')
        const iconSize = { '/icon-192.png': 192, '/icon-512.png': 512, '/apple-touch-icon.png': 180 }[url.pathname]
        if (iconSize) {
          const l = laptop()
          return send(res, 200, makeIcon(iconSize, l.theme.accent, l.theme.bg, iconText(l.name)), 'image/png')
        }
        if (url.pathname === '/manifest.webmanifest') {
          const key = url.searchParams.get('k') ?? ''
          const paired = /^[A-Za-z0-9_-]{20,64}$/.test(key) && auth.verify(ip, key).ok
          return send(res, 200, {
            name: `Vibe Edit · ${laptop().name}`, short_name: `Edit ${laptop().name}`.slice(0, 12), display: 'standalone', background_color: laptop().theme.bg, theme_color: laptop().theme.bg, start_url: paired ? `/?k=${key}` : '/',
            icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
          }, 'application/manifest+json')
        }
        if (url.pathname.startsWith('/shot/')) {
          // a screenshot picture, for the tap-point picker (an <img> cannot send a header, so ?k= is accepted here too)
          if (!shots) return send(res, 404, { error: 'Not available.' })
          const who = auth.verify(ip, url.searchParams.get('k') ?? '')
          if (!who.ok) return send(res, who.status, { error: who.error })
          const file = shots.pathOf(url.pathname.slice('/shot/'.length))
          if (!file) return send(res, 404, { error: 'No such picture.' })
          const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' }[extname(file)] ?? 'application/octet-stream'
          return send(res, 200, readFileSync(file), type)
        }
        if (url.pathname.startsWith('/sync/file/')) {
          // Another laptop of the owner copies files from here (see sync.mjs). A pairing key in the header, a fixed folder per root, no path can leave it.
          if (!sync) return send(res, 404, { error: 'Not available.' })
          const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
          const who = auth.verify(ip, bearer)
          if (!who.ok) return send(res, who.status, { error: who.error })
          let rest
          try {
            rest = url.pathname.slice('/sync/file/'.length).split('/').map(decodeURIComponent)
          } catch {
            return send(res, 404, { error: 'No such file.' })
          }
          const f = sync.fileOf(rest[0], rest.slice(1).join('/'))
          if (!f) return send(res, 404, { error: 'No such file.' })
          const range = rangeOf(req.headers.range, f.size)
          if (range === 'bad') {
            res.writeHead(416, { ...HEADERS, 'Content-Range': `bytes */${f.size}` })
            return res.end()
          }
          const { start, end } = range ?? { start: 0, end: f.size - 1 }
          res.writeHead(range ? 206 : 200, { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': f.size ? end - start + 1 : 0, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${f.size}` } : {}) })
          if (!f.size) return res.end()
          return createReadStream(f.path, { start, end }).on('error', () => res.destroy()).pipe(res)
        }
        if (url.pathname.startsWith('/export/')) {
          // Media players cannot send a header, so this one GET route also accepts the pairing key as ?k=
          if (!exports) return send(res, 404, { error: 'Not available.' })
          const who = auth.verify(ip, url.searchParams.get('k') ?? '')
          if (!who.ok) return send(res, who.status, { error: who.error })
          let name
          try {
            name = decodeURIComponent(url.pathname.slice('/export/'.length))
          } catch {
            return send(res, 404, { error: 'No such file.' })
          }
          const file = exports.pathOf(name)
          if (!file) return send(res, 404, { error: 'No such file.' })
          const size = exports.list().find((f) => f.name === name).size
          const range = rangeOf(req.headers.range, size)
          const headers = { 'Content-Type': exports.typeOf(name), 'Accept-Ranges': 'bytes', ...HEADERS }
          if (url.searchParams.get('dl') === '1') headers['Content-Disposition'] = `attachment; filename="${name.replace(/"/g, '')}"`
          if (range === 'bad') {
            res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` })
            return res.end()
          }
          const { start, end } = range ?? { start: 0, end: size - 1 }
          res.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': size ? end - start + 1 : 0, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) })
          if (!size) return res.end()
          return createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res)
        }
        const f = files[url.pathname]
        return f ? send(res, 200, f.body, f.type) : send(res, 404, { error: 'Not found.' })
      }
      if (req.method === 'POST' && url.pathname === '/upload/shot') {
        if (!shots) return send(res, 404, { error: 'Not available.' })
        const who = auth.verify(ip, /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])
        if (!who.ok) return send(res, who.status, { error: who.error })
        const pr = projects?.get(String(url.searchParams.get('project') ?? ''))
        if (!pr) return send(res, 400, { error: 'Open a project first.' })
        const zipUp = url.searchParams.get('zip') === '1' // one zip with many pictures: the owner downloads once and adds all at once
        let buf
        try {
          buf = await readPiece(req, zipUp ? MAX_ZIP + 1024 : MAX_PIECE)
        } catch (e) {
          return send(res, 400, { error: e.message })
        }
        if (zipUp) {
          let entries
          try {
            entries = readZip(buf).sort((a, b) => zipOrder.compare(a.name, b.name))
          } catch (e) {
            return send(res, 400, { error: e.message })
          }
          let added = 0
          let skipped = 0
          for (const en of entries) {
            const r = shots.add(en.data, en.name, pr.id)
            if (r.error) skipped++
            else added++
          }
          log(`screenshots from a zip: ${added} added, ${skipped} skipped\n`)
          return added ? send(res, 200, { added, skipped }) : send(res, 400, { error: 'There are no PNG, JPG or WEBP pictures in that zip.' })
        }
        const r = shots.add(buf, url.searchParams.get('name'), pr.id)
        log(r.error ? `screenshot refused: ${r.error}\n` : `screenshot added ${r.id}\n`)
        return send(res, r.error ? 400 : 200, r)
      }
      if (req.method === 'POST' && url.pathname === '/upload/piece') {
        if (!uploads) return send(res, 404, { error: 'Not available.' })
        const who = auth.verify(ip, /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])
        if (!who.ok) return send(res, who.status, { error: who.error })
        const offset = Number(url.searchParams.get('offset'))
        if (!Number.isSafeInteger(offset) || offset < 0) return send(res, 400, { error: 'Bad offset.' })
        let buf
        try {
          buf = await readPiece(req)
        } catch (e) {
          return send(res, 400, { error: e.message })
        }
        const r = await uploads.put(url.searchParams.get('id'), offset, buf)
        if (r.status === 200 && r.done) log(`upload finished ${url.searchParams.get('id')}\n`)
        return send(res, r.status, r.status === 200 ? { received: r.received, done: r.done } : { error: r.error, received: r.received })
      }
      if (req.method !== 'POST' || !url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found.' })
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
      const who = auth.verify(ip, bearer)
      if (!who.ok) return send(res, who.status, { error: who.error })
      const body = await readBody(req, url.pathname === '/api/plan/render' ? MAX_PLAN_BODY : MAX_BODY)
      switch (url.pathname) {
        case '/api/state': {
          const r = vibe.running()
          return send(res, 200, { name: laptop().name, available: vibe.available(), reports: vibe.reports(), running: r ? { id: r.id, url: r.url } : null })
        }
        case '/api/analyze': {
          const r = vibe.start(body.url, body.lang)
          log(r.error ? `analyze refused: ${r.error}\n` : `analyze started ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/job/current':
          return send(res, 200, { job: vibe.current() ? { ...vibe.current(), report: '' } : null })
        case '/api/job': {
          const j = vibe.job(body.id)
          return j ? send(res, 200, { ...j, report: cleanReport(j.report) }) : send(res, 404, { error: 'Unknown job.' })
        }
        case '/api/queue/start': {
          if (!queue || !uploads || !ids12(body.ids, 50)) return send(res, 400, { error: 'Pick some videos first.' })
          const r = queue.add(body.ids, body.lang)
          log(`queue: ${r.added} videos added\n`)
          return send(res, 200, r)
        }
        case '/api/queue/state':
          return send(res, queue ? 200 : 404, queue ? queue.state() : { error: 'Not available.' })
        case '/api/queue/retry':
          return send(res, queue ? 200 : 404, queue ? queue.retryFailed() : { error: 'Not available.' })
        case '/api/queue/stop':
          return send(res, queue ? 200 : 404, queue ? queue.stop() : { error: 'Not available.' })
        case '/api/queue/clear':
          return send(res, queue ? 200 : 404, queue ? queue.clearFinished() : { error: 'Not available.' })
        case '/api/voices':
          return send(res, 200, { voices: [{ id: OWN_VOICE, label: 'Your own voice (the video\'s sound, captioned)' }, ...VOICES.map((id) => ({ id, label: VOICE_LABELS[id] }))] })
        case '/api/voice-test': {
          const r = vibe.startVoiceTest(Array.isArray(body.voices) ? body.voices.filter((v) => VOICES.includes(v)) : [])
          log(r.error ? `voice test refused: ${r.error}\n` : `voice test started ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/sync/manifest': {
          if (!sync) return send(res, 404, { error: 'Not available.' })
          return send(res, 200, { files: sync.manifest(Array.isArray(body.roots) ? body.roots.map(String) : undefined) })
        }
        case '/api/sync/peers': {
          if (!sync) return send(res, 200, { peers: [], status: { running: false, phase: 'idle' } })
          return send(res, 200, { peers: sync.peers.list(), status: sync.status() })
        }
        case '/api/sync/peer-add': {
          if (!sync) return send(res, 404, { error: 'Not available.' })
          const r = sync.peers.add(body.name, body.url)
          log(r.error ? `sync: laptop not added (${r.error})\n` : `sync: laptop added ${r.peer.name}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/sync/peer-remove': {
          if (!sync) return send(res, 404, { error: 'Not available.' })
          return send(res, 200, { ok: sync.peers.remove(String(body.id ?? '')) })
        }
        case '/api/sync/start': {
          if (!sync) return send(res, 404, { error: 'Not available.' })
          const r = sync.start(String(body.peer ?? ''), { originals: body.originals === true, referenceVideos: body.referenceVideos === true })
          log(r.error ? `sync refused: ${r.error}\n` : 'sync started\n')
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/sync/status': {
          return send(res, 200, sync ? sync.status() : { running: false, phase: 'idle' })
        }
        case '/api/sync/stop': {
          return send(res, 200, { stopped: Boolean(sync?.stop()) })
        }
        case '/api/sync/invite': {
          // A link another laptop pastes to copy from this one: a NEW pairing key, so only a paired phone can ask for it.
          if (!invite) return send(res, 404, { error: 'Not available.' })
          try {
            return send(res, 200, { url: invite('Laptop sync') })
          } catch (err) {
            return send(res, 400, { error: String(err?.message ?? err).slice(0, 200) })
          }
        }
        case '/api/shots/list': {
          if (!shots || !projects?.get(String(body.project ?? ''))) return send(res, 200, { shots: [] })
          return send(res, 200, { shots: shots.list(String(body.project)) })
        }
        case '/api/shots/delete': {
          if (!shots) return send(res, 404, { error: 'Not available.' })
          return send(res, 200, { ok: shots.remove(String(body.id ?? '')) })
        }
        case '/api/plan/render': {
          if (!uploads || !projects) return send(res, 404, { error: 'Not available.' })
          if (!uploadsDir) return send(res, 404, { error: 'Not available.' })
          const pr = projects.get(String(body.project ?? ''))
          if (!pr) return send(res, 400, { error: 'Open a project first.' })
          const videos = uploads.list(pr.id).filter((u) => u.status === 'done').map((u) => ({ id: u.id, name: u.name, path: uploads.pathOf(u.id) })).filter((v) => v.path)
          if (!videos.length) return send(res, 400, { error: 'There are no videos in this project yet.' })
          // "+ Shot https://raw.githubusercontent.com/...": the laptop downloads the picture once, keeps it as a normal screenshot and the plan then says "Shot N"
          let planText = String(body.text ?? '').slice(0, 20000)
          const links = shotLinks(planText)
          if (links.all.length) {
            if (!shots) return send(res, 400, { error: 'Screenshots are not available.' })
            if (links.all.length > MAX_URLS) return send(res, 400, { error: `At most ${MAX_URLS} picture links in one plan.` })
            const refused = links.all.find((u) => !links.ok.includes(u))
            if (refused) return send(res, 400, { error: 'Only https://raw.githubusercontent.com/... links can be used for a Shot.' })
            for (const u of links.ok) {
              let id = shots.findBySrc(pr.id, u)
              if (!id) {
                try {
                  const r = shots.add(await downloadShot(u, fetchPic), u.split('/').pop(), pr.id, u)
                  if (r.error) return send(res, 400, { error: `${u.split('/').pop()}: ${r.error}` })
                  id = r.id
                  log(`screenshot downloaded from a link: ${id}\n`)
                } catch (e) {
                  return send(res, 400, { error: e.message })
                }
              }
              const number = shots.list(pr.id).find((s) => s.id === id)?.number
              planText = planText.replace(new RegExp(`\\bShot\\s+${u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'), `Shot ${number}`)
            }
          }
          const { plan, errors } = parsePlan(planText, videos, {
            voice: VOICES.includes(body.voice) || body.voice === OWN_VOICE ? body.voice : undefined,
            speed: Number(body.speed) >= 0.8 && Number(body.speed) <= 1.3 ? Number(body.speed) : undefined,
            sound: body.sound === 'quiet' ? 'quiet' : body.sound === 'off' ? 'off' : undefined,
            reframe: body.reframe === 'fill' ? 'fill' : body.reframe === 'fit' ? 'fit' : undefined,
            captions: ['off', 'on', 'spicy', 'keywords', 'capcut'].includes(body.captions) ? body.captions : undefined,
            title: typeof body.title === 'string' ? body.title : undefined,
            zoom: ['off', 'slow', 'punch'].includes(body.zoom) ? body.zoom : undefined,
            music: ['off', 'chill', 'upbeat'].includes(body.music) ? body.music : undefined,
            shape: ['vertical', 'horizontal', 'square'].includes(body.shape) ? body.shape : pr.format,
          }, shots && shots.list ? shots.list(pr.id).map((s) => ({ ...s, path: shots.pathOf(s.id) })).filter((s) => s.path) : [])
          if (!plan) return send(res, 400, { error: errors[0], errors })
          if (plan.voice === OWN_VOICE) {
            // the captions are the words of each video's saved report; a video without one has to be analysed first
            const cache = new Map()
            for (const part of plan.parts) {
              for (const r of part.ranges) {
                if (!cache.has(r.id)) {
                  const u = uploads.list(pr.id).find((x) => x.id === r.id)
                  cache.set(r.id, u ? vibe.transcript(reportIdFor(u)) : null)
                }
                const segs = cache.get(r.id)
                if (!segs) return send(res, 400, { error: `${r.name} has no transcript yet. Select it and tap Analyze first.` })
                r.segments = segs.filter((s) => s.end > r.start && s.start < r.end)
              }
            }
          }
          const dir = join(uploadsDir, 'plans')
          mkdirSync(dir, { recursive: true })
          const file = join(dir, `${randomBytes(6).toString('hex')}.json`)
          writeFileSync(file, JSON.stringify({ name: pr.name, ...plan }))
          const r = vibe.startRender(file, `${slug(pr.name)}-reel`)
          if (!r.error) exports?.claim(`${slug(pr.name)}-reel`, pr.id)
          log(r.error ? `render refused: ${r.error}\n` : `render started ${r.id}: ${plan.parts.length} parts, voice ${plan.voice}\n`)
          return send(res, r.error ? 400 : 200, r.error ? r : { ...r, parts: plan.parts.length })
        }
        case '/api/graphics-test': {
          const r = vibe.startGraphicsTest()
          log(r.error ? `graphics test refused: ${r.error}\n` : `graphics test started ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/exports/list':
          if (!exports) return send(res, 404, { error: 'Not available.' })
          if (body.project) {
            const pr = projects?.get(String(body.project))
            return send(res, 200, { files: pr ? exports.forProject(pr.id, `${slug(pr.name)}-reel`) : [] }) // each project has its own exports
          }
          return send(res, 200, { files: body.scope === 'graphics' ? exports.others() : exports.list() })
        case '/api/exports/delete': {
          const ok = Boolean(exports?.remove(body.name))
          if (ok) log(`export deleted ${body.name}\n`)
          return send(res, 200, { ok })
        }
        case '/api/upload/start': {
          if (!uploads) return send(res, 404, { error: 'Not available.' })
          const proj = String(body.project ?? '')
          if (proj && !projects?.get(proj)) return send(res, 400, { error: 'Unknown project.' })
          const r = uploads.start(body.name, body.size, proj)
          if (!r.error) log(`upload ${r.resumed ? 'resumed' : 'started'} ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/upload/status': {
          const st = uploads?.status(body.id)
          return st ? send(res, 200, st) : send(res, 404, { error: 'Unknown upload.' })
        }
        case '/api/upload/list': {
          if (!uploads) return send(res, 404, { error: 'Not available.' })
          const want = body.project === undefined ? undefined : String(body.project)
          if (want && !projects?.get(want)) return send(res, 400, { error: 'Unknown project.' })
          return send(res, 200, { files: uploads.list(want).map((u) => ({ ...u, analyzed: u.status === 'done' && Boolean(reportIdFor(u)) })) })
        }
        case '/api/upload/report': {
          const u = uploads?.list().find((x) => x.id === String(body.id ?? ''))
          const rid = u ? reportIdFor(u) : ''
          return rid ? send(res, 200, { name: u.name, report: cleanReport(vibe.report(rid)) }) : send(res, 404, { error: 'This video has not been analysed yet.' })
        }
        case '/api/projects/brief': {
          if (!uploads || !projects) return send(res, 404, { error: 'Not available.' })
          const id = String(body.project ?? '')
          const pr = id ? projects.get(id) : { name: 'Unsorted videos', format: '' }
          if (!pr) return send(res, 400, { error: 'Unknown project.' })
          const videos = uploads.list(id).filter((u) => u.status === 'done').map((u) => {
            const rid = reportIdFor(u)
            return { name: u.name, text: rid ? vibe.report(rid) : null }
          })
          if (!videos.length) return send(res, 400, { error: 'There are no videos in this project yet.' })
          const b = buildBrief({ projectName: pr.name, formatText: FORMATS[pr.format] ?? '', videos, goal: body.goal })
          log(`brief copied for ${id || 'unsorted'}: ${b.included} of ${videos.length} analysed\n`)
          return send(res, 200, b)
        }
        case '/api/upload/assign': {
          if (!uploads || !ids12(body.ids, 200)) return send(res, 400, { error: 'Pick some videos first.' })
          const proj = String(body.project ?? '')
          if (proj && !projects?.get(proj)) return send(res, 400, { error: 'Unknown project.' })
          const n = uploads.assign(body.ids, proj)
          log(`moved ${n} videos to ${proj || 'unsorted'}\n`)
          return send(res, 200, { moved: n })
        }
        case '/api/upload/delete-many': {
          if (!uploads || !ids12(body.ids, 200)) return send(res, 400, { error: 'Pick some videos first.' })
          const n = uploads.removeMany(body.ids)
          log(`deleted ${n} videos\n`)
          return send(res, 200, { deleted: n })
        }
        case '/api/projects/list': {
          if (!projects || !uploads) return send(res, 404, { error: 'Not available.' })
          const counts = {}
          for (const u of uploads.list()) if (u.status === 'done') counts[u.project] = (counts[u.project] ?? 0) + 1
          return send(res, 200, { projects: projects.list().map((p) => ({ ...p, count: counts[p.id] ?? 0 })), unsorted: counts[''] ?? 0, formats: FORMATS })
        }
        case '/api/projects/create': {
          if (!projects) return send(res, 404, { error: 'Not available.' })
          const r = projects.create(body.name, body.format)
          if (!r.error) {
            library?.ensure(r.project.folder)
            log(`project created ${r.project.id}\n`)
          }
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/projects/rename': {
          if (!projects) return send(res, 404, { error: 'Not available.' })
          const r = projects.rename(body.id, body.name)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/projects/delete': {
          if (!projects || !uploads) return send(res, 404, { error: 'Not available.' })
          const id = String(body.id ?? '')
          if (!projects.get(id)) return send(res, 404, { error: 'Unknown project.' })
          const moved = uploads.assign(uploads.list(id).map((u) => u.id), '') // the videos are kept, as Unsorted
          projects.remove(id)
          log(`project deleted ${id}, ${moved} videos kept as unsorted\n`)
          return send(res, 200, { ok: true, moved })
        }
        case '/api/library/list': {
          if (!library || !uploads || !projects) return send(res, 404, { error: 'Not available.' })
          const pr = projects.get(String(body.project ?? ''))
          if (!pr) return send(res, 400, { error: 'Open a project first.' })
          library.ensure(pr.folder)
          // "added" = this very file (by its id) or, after the projects were copied to another laptop (other paths, other ids), the same name and size
          const have = uploads.list(pr.id)
          const added = new Set(have.filter((u) => u.origin).map((u) => u.origin))
          const sameFile = new Set(have.filter((u) => u.source === 'laptop').map((u) => `${u.name}|${u.size}`))
          return send(res, 200, { where: library.where(pr.folder), extra: library.extraFolders(), files: library.list(pr.folder).map((f) => ({ ...f, added: added.has(f.id) || sameFile.has(`${f.name}|${f.size}`) })) })
        }
        case '/api/library/add': {
          if (!library || !uploads || !projects) return send(res, 404, { error: 'Not available.' })
          const pr = projects.get(String(body.project ?? ''))
          if (!pr) return send(res, 400, { error: 'Open a project first.' })
          if (!ids12(body.ids, 50)) return send(res, 400, { error: 'Pick some videos first.' })
          const added = []
          const failed = []
          for (const id of body.ids) {
            const f = library.pathOf(pr.folder, id)
            if (!f) {
              failed.push({ id, message: 'That video is no longer there.' })
              continue
            }
            if (uploads.list(pr.id).some((u) => u.origin === id || (u.source === 'laptop' && u.name === f.name && u.size === f.size))) {
              failed.push({ id, name: f.name, message: 'Already in this project.' })
              continue
            }
            const r = await uploads.addFromLaptop(f.path, f.name, pr.id, id)
            if (r.error) failed.push({ id, name: f.name, message: r.error })
            else added.push(r.id)
          }
          log(`added ${added.length} laptop videos to ${pr.id}, ${failed.length} failed\n`)
          return send(res, 200, { added: added.length, failed })
        }
        case '/api/upload/delete': {
          const ok = Boolean(uploads?.remove(body.id))
          if (ok) log(`upload deleted ${body.id}\n`)
          return send(res, 200, { ok })
        }
        case '/api/analyze-file': {
          if (!uploads) return send(res, 404, { error: 'Not available.' })
          const r = vibe.startFile(uploads.pathOf(body.id), uploads.titleOf(body.id), body.lang)
          log(r.error ? `analyze file refused: ${r.error}\n` : `analyze file started ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/stop':
          log('stop requested\n')
          return send(res, 200, { ok: vibe.stop(body.id) })
        case '/api/delete':
          return send(res, 200, { ok: vibe.remove(body.id) })
        case '/api/clear': {
          const r = vibe.clear()
          log(r.error ? 'clear refused\n' : `cleared ${r.removed} reports\n`)
          return send(res, r.error ? 409 : 200, r)
        }
        case '/api/report': {
          const text = vibe.report(body.id)
          return text === null ? send(res, 404, { error: 'No such report.' }) : send(res, 200, { report: cleanReport(text) })
        }
        default:
          return send(res, 404, { error: 'Not found.' })
      }
    } catch (err) {
      log(`error: ${err.message}\n`)
      if (!res.headersSent) send(res, 400, { error: 'Bad request.' })
    }
  })
}
