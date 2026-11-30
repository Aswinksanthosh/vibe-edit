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

import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createReadStream } from 'node:fs'
import { isAllowedAddress } from './net.mjs'
import { rangeOf } from './exports.mjs'

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web')
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
}
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}
const MAX_BODY = 4096
const MAX_PIECE = 16 * 1024 * 1024 + 1024

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, ...HEADERS })
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
}

/** The raw bytes of one upload piece (needs a Content-Length so a cut connection can never leave half a piece). */
function readPiece(req) {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'])
    if (!Number.isInteger(len) || len <= 0 || len > MAX_PIECE) return reject(new Error('Bad piece size.'))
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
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

export function createApp({ config, auth, vibe, uploads = null, exports = null, log = () => {} }) {
  const files = Object.fromEntries(Object.entries(FILES).map(([p, [f, type]]) => [p, { body: readFileSync(join(WEB, f)), type }]))
  return createServer(async (req, res) => {
    try {
      if (!isAllowedAddress(req.socket.remoteAddress, config.allow)) return send(res, 403, { error: 'Not allowed from this network.' })
      const url = new URL(req.url ?? '/', 'http://x')
      const ip = req.socket.remoteAddress ?? ''
      if (req.method === 'GET') {
        if (url.pathname === '/health') return send(res, 200, 'ok', 'text/plain')
        if (url.pathname === '/manifest.webmanifest') {
          const key = url.searchParams.get('k') ?? ''
          const paired = /^[A-Za-z0-9_-]{20,64}$/.test(key) && auth.verify(ip, key).ok
          return send(res, 200, {
            name: 'Vibe Edit', short_name: 'Vibe Edit', display: 'standalone', background_color: '#0e1116', theme_color: '#0e1116', start_url: paired ? `/?k=${key}` : '/',
            icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
          }, 'application/manifest+json')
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
      const body = await readBody(req)
      switch (url.pathname) {
        case '/api/state': {
          const r = vibe.running()
          return send(res, 200, { available: vibe.available(), reports: vibe.reports(), running: r ? { id: r.id, url: r.url } : null })
        }
        case '/api/analyze': {
          const r = vibe.start(body.url, body.lang)
          log(r.error ? `analyze refused: ${r.error}\n` : `analyze started ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/job': {
          const j = vibe.job(body.id)
          return j ? send(res, 200, j) : send(res, 404, { error: 'Unknown job.' })
        }
        case '/api/graphics-test': {
          const r = vibe.startGraphicsTest()
          log(r.error ? `graphics test refused: ${r.error}\n` : `graphics test started ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/exports/list':
          return send(res, exports ? 200 : 404, exports ? { files: exports.list() } : { error: 'Not available.' })
        case '/api/exports/delete': {
          const ok = Boolean(exports?.remove(body.name))
          if (ok) log(`export deleted ${body.name}\n`)
          return send(res, 200, { ok })
        }
        case '/api/upload/start': {
          if (!uploads) return send(res, 404, { error: 'Not available.' })
          const r = uploads.start(body.name, body.size)
          if (!r.error) log(`upload ${r.resumed ? 'resumed' : 'started'} ${r.id}\n`)
          return send(res, r.error ? 400 : 200, r)
        }
        case '/api/upload/status': {
          const st = uploads?.status(body.id)
          return st ? send(res, 200, st) : send(res, 404, { error: 'Unknown upload.' })
        }
        case '/api/upload/list':
          return send(res, uploads ? 200 : 404, uploads ? { files: uploads.list() } : { error: 'Not available.' })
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
          return text === null ? send(res, 404, { error: 'No such report.' }) : send(res, 200, { report: text })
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
