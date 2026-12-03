/**
 * The vibe-edit side of the hub: a phone sends a video LINK, the laptop runs `vibe analyze` on it and the
 * phone reads the text report. Safety: only http(s) links to known video sites are accepted (never a file path,
 * never a home-network address), the link goes to the command as one argument after `--`, one job at a time.
 */

import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_HOSTS = ['instagram.com', 'youtube.com', 'youtu.be', 'tiktok.com', 'facebook.com', 'fb.watch', 'x.com', 'twitter.com', 'vimeo.com', 'reddit.com']
const LANGS = ['en', 'ml']
const REPORT_ID = /^[0-9a-f]{8}$/

export function checkUrl(raw, hosts = DEFAULT_HOSTS) {
  const text = String(raw ?? '').trim()
  if (!text || text.length > 500) return { error: 'Paste one video link.' }
  let u
  try {
    u = new URL(text)
  } catch {
    return { error: 'That does not look like a link.' }
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return { error: 'Only normal http(s) links work.' }
  const h = u.hostname.toLowerCase()
  if (!hosts.some((d) => h === d || h.endsWith(`.${d}`))) return { error: `Only these sites are allowed: ${hosts.join(', ')}.` }
  return { url: u.href }
}

const PROGRESS = /^@@PROGRESS (\d{1,3}) (.*)$/

/** Splits stderr text into lines (also on carriage returns, which progress bars use). Only @@PROGRESS lines drive the bar. */
function eachLine(chunk, fn) {
  for (const line of String(chunk).split(/[\r\n]+/)) if (line.trim()) fn(line.trim())
}

/** `command` is the program and its leading arguments, e.g. [python.exe, vibe.py]. `dir` is the vibe-edit folder. */
export function createVibe({ dir, command, graphics = null, hosts = DEFAULT_HOSTS, timeoutMs = 20 * 60_000, now = Date.now }) {
  const jobs = new Map()
  let running = null

  const out = () => join(dir, 'out')
  const available = () => existsSync(join(dir, 'vibe.py'))

  function start(rawUrl, lang = 'en') {
    const c = checkUrl(rawUrl, hosts)
    if (c.error) return { error: c.error }
    return begin({ label: c.url, argv: ['--', c.url] }, lang)
  }

  /** Analyse a video file the phone uploaded. `file` is a path the SERVER chose (never typed by a phone). */
  function startFile(file, title, lang = 'en', { cpu = false } = {}) {
    if (!file) return { error: 'That upload is not finished or does not exist.' }
    return begin({ label: String(title || 'Uploaded video').slice(0, 100), argv: [`--title=${String(title || '').slice(0, 100)}`, ...(cpu ? ['--cpu'] : []), '--', file] }, lang)
  }

  /** The motion graphics test: renders a short animated title three ways (see graphics/test.mjs). */
  function startGraphicsTest() {
    if (!graphics) return { error: 'The graphics test is not available.' }
    return begin({ label: 'Motion graphics test', argv: [], command: graphics, ready: () => existsSync(graphics[1]) }, 'en')
  }

  /** Says one sentence in several voices (see `vibe.py voice-test`). Only voice ids from the fixed list are accepted. */
  function startVoiceTest(voices = []) {
    const list = [...new Set(voices)]
    if (list.some((v) => !/^[a-z]{2}_[a-z]+$/.test(String(v)))) return { error: 'Unknown voice.' }
    return begin({ label: 'Voice test', argv: [], command: [...command, 'voice-test', ...(list.length ? ['--voices', list.join(',')] : [])] }, 'en')
  }

  /** Makes the video from a plan file the SERVER wrote (see phone/src/plan.mjs). `name` is a safe file base name. */
  function startRender(planFile, name) {
    if (!planFile || !/^[\w .()-]{1,60}$/.test(String(name))) return { error: 'Bad plan.' }
    return begin({ label: 'Making the video', argv: [], command: [...command, 'render', '--plan', planFile, '--name', String(name)] }, 'en')
  }

  function begin(target, lang) {
    if (!LANGS.includes(lang)) return { error: 'Unknown language.' }
    if (!(target.ready ? target.ready() : available())) return { error: 'vibe-edit was not found next to the other projects. Clone it into the same folder and run its Install.cmd.' }
    if (running) return { error: 'Another video is being analysed. Wait for it to finish.', busy: running }
    const job = { id: randomBytes(6).toString('hex'), url: target.label, status: 'running', started: now(), progress: 'Starting', percent: 0, report: '', error: '' }
    jobs.set(job.id, job)
    while (jobs.size > 20) jobs.delete(jobs.keys().next().value)
    running = job.id
    let stdout = ''
    let stderr = ''
    const finish = (ok, text) => {
      if (job.status !== 'running') return
      job.status = job.stopped ? 'stopped' : ok ? 'done' : 'error'
      if (ok) job.report = stdout
      else job.error = job.stopped ? 'Stopped.' : text
      running = null
      clearTimeout(timer)
    }
    let child
    try {
      child = spawn((target.command ?? command)[0], target.command ? [...target.command.slice(1), ...target.argv] : [...command.slice(1), 'analyze', '--lang', lang, ...target.argv], { cwd: dir, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    } catch (e) {
      finish(false, `Could not start: ${e.message}`)
      return { id: job.id }
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(false, 'Took too long (20 minutes) and was stopped.')
    }, timeoutMs)
    timer.unref?.()
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => {
      eachLine(d, (line) => {
        const m = PROGRESS.exec(line)
        if (m) {
          job.percent = Math.min(100, Number(m[1]))
          job.progress = m[2].slice(0, 120)
        } else stderr = `${stderr}${line}\n`.slice(-3000) // everything else is kept only to explain a failure
      })
    })
    job.child = child
    child.on('error', (e) => finish(false, `Could not start: ${e.message}. Run vibe-edit's Install.cmd first.`))
    child.on('close', (code) => finish(code === 0 && stdout.trim().length > 0 && !job.stopped, (stderr.split(/\r?\n/).filter(Boolean).slice(-4).join('\n') || `Stopped with code ${code}.`).slice(0, 600)))
    return { id: job.id }
  }

  /** Stops the running video (and the programs it started: yt-dlp, ffmpeg). */
  function stop(id) {
    const j = jobs.get(String(id))
    if (!j || j.status !== 'running' || !j.child) return false
    j.stopped = true
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(j.child.pid), '/t', '/f'], { windowsHide: true }).on('error', () => {})
      else j.child.kill('SIGKILL')
    } catch {
      // already gone
    }
    return true
  }

  const job = (id) => {
    const j = jobs.get(String(id))
    return j ? { id: j.id, url: j.url, status: j.status, seconds: Math.round((now() - j.started) / 1000), progress: j.progress, percent: j.percent, report: j.report, error: j.error } : null
  }

  /** The job that is running now, or else the most recent one (so a page opened later can still show how it ended). */
  const current = () => (running ? job(running) : jobs.size ? job([...jobs.keys()].pop()) : null)

  function reports() {
    let ids
    try {
      ids = readdirSync(out())
    } catch {
      return []
    }
    return ids
      .filter((id) => REPORT_ID.test(id) && existsSync(join(out(), id, 'report.md')))
      .map((id) => {
        const file = join(out(), id, 'report.md')
        return { id, title: (readFileSync(file, 'utf8').split('\n', 1)[0] || '').replace(/^#\s*/, '').slice(0, 100) || id, at: statSync(file).mtimeMs }
      })
      .sort((a, b) => b.at - a.at)
      .slice(0, 30)
  }

  const hasReport = (id) => REPORT_ID.test(String(id)) && existsSync(join(out(), String(id), 'report.md'))
  const report = (id) => (REPORT_ID.test(String(id)) && existsSync(join(out(), String(id), 'report.md')) ? readFileSync(join(out(), String(id), 'report.md'), 'utf8') : null)

  /** The timed words of a saved report: [{ start, end, text }], or null when there is none. */
  function transcript(id) {
    if (!REPORT_ID.test(String(id))) return null
    const f = join(out(), String(id), 'transcript.json')
    if (!existsSync(f)) return null
    try {
      const segs = JSON.parse(readFileSync(f, 'utf8')).segments
      return Array.isArray(segs) ? segs.map((s) => ({ start: Number(s.start), end: Number(s.end), text: String(s.text ?? '') })).filter((s) => s.end > s.start && s.text.trim()) : null
    } catch {
      return null
    }
  }

  /** Deletes one saved report (its whole folder: video, transcript, numbers). */
  function remove(id) {
    if (!REPORT_ID.test(String(id)) || !existsSync(join(out(), String(id)))) return false
    rmSync(join(out(), String(id)), { recursive: true, force: true })
    return true
  }

  function clear() {
    if (running) return { error: 'A video is being analysed. Stop it or wait first.' }
    let n = 0
    for (const r of reports()) if (remove(r.id)) n++
    return { removed: n }
  }

  return { current, outDir: out, start, startFile, startGraphicsTest, startVoiceTest, startRender, stop, remove, clear, job, reports, report, transcript, hasReport, available, running: () => (running ? jobs.get(running) : null) }
}
