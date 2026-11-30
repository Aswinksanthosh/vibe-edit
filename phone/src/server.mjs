/**
 * The Vibe Edit phone page and its small API. A request must come from an allowed network (this PC, Tailscale)
 * AND carry a paired phone's key in the Authorization header.
 *
 *   GET  /, /app.js, /app.css, icons, /health, /manifest.webmanifest?k=KEY
 *   POST /api/state                  earlier reports + whether a video is being analysed right now
 *   POST /api/analyze { url, lang }  start analysing a link (one at a time)
 *   POST /api/job     { id }         progress / result of a job
 *   POST /api/report  { id }         an earlier report
 *   POST /api/stop    { id }         stop the running video
 *   POST /api/delete  { id }         delete one earlier report
 *   POST /api/clear                  delete all earlier reports
 */

import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAllowedAddress } from './net.mjs'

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

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, ...HEADERS })
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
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

export function createApp({ config, auth, vibe, log = () => {} }) {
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
        const f = files[url.pathname]
        return f ? send(res, 200, f.body, f.type) : send(res, 404, { error: 'Not found.' })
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
