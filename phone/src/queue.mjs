/**
 * The analysis queue. It lives on the LAPTOP, not in the phone's browser, so it keeps going when the phone sleeps,
 * loses signal or is closed. Videos are analysed one after another. A video that fails is tried again (3 attempts in all,
 * the last one on the CPU only, in case the graphics card path is what keeps failing). A job that "finishes" but whose
 * transcript failed counts as a failure too. The list is saved to a file, so a restart of this program carries on.
 */

import { reportIdFromText } from './brief.mjs'
import { readJson, writeAtomic } from './fsutil.mjs'

export const MAX_ATTEMPTS = 3
/** The report line vibe.py writes when the speech-to-text step failed (a deliberate skip or a silent video is not a failure). */
export const TRANSCRIPT_FAILED = /Transcript: not available \((?!skipped|video has no audio)([^\n]*)\)/

export function createQueue({ vibe, uploads, statePath, retryDelayMs = 5000, busyDelayMs = 3000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  let items = []
  let lang = 'en'
  let running = false // the loop is running
  let stopped = false
  let current = null // job id being watched
  const loaded = readJson(statePath, null)
  if (loaded && Array.isArray(loaded.items)) {
    items = loaded.items.filter((i) => i && typeof i.id === 'string')
    lang = loaded.lang === 'ml' ? 'ml' : 'en'
    for (const i of items) if (i.status === 'running') i.status = 'waiting' // it was cut off: try it again
  }

  const save = () => writeAtomic(statePath, `${JSON.stringify({ items, lang })}\n`)

  async function watch(jobId) {
    for (;;) {
      const j = vibe.job(jobId)
      if (!j) return { status: 'error', error: 'The job disappeared.' }
      if (j.status !== 'running') return j
      await sleep(400)
    }
  }

  async function loop() {
    if (running) return
    running = true
    try {
      for (;;) {
        const item = items.find((i) => i.status === 'waiting')
        if (!item || stopped) break
        const file = uploads.pathOf(item.id)
        if (!file) {
          item.status = 'failed'
          item.error = 'The video is gone (deleted?).'
          save()
          continue
        }
        item.status = 'running'
        item.attempts = (item.attempts ?? 0) + 1
        item.error = ''
        save()
        const cpu = item.attempts >= MAX_ATTEMPTS // the last try avoids the graphics card
        const r = vibe.startFile(file, uploads.titleOf(item.id), lang, { cpu })
        if (r.error) {
          if (r.busy) {
            // Something else (a link) is being analysed: wait, and do not count this as an attempt.
            item.status = 'waiting'
            item.attempts--
            save()
            await sleep(busyDelayMs)
            continue
          }
          item.status = 'failed'
          item.error = r.error
          save()
          continue
        }
        current = r.id
        item.job = r.id
        save()
        const j = await watch(r.id)
        current = null
        item.job = ''
        let problem = ''
        if (j.status === 'stopped') {
          item.status = 'stopped'
          save()
          continue
        }
        if (j.status === 'done') {
          const m = TRANSCRIPT_FAILED.exec(j.report)
          if (!m) {
            item.status = 'done'
            const rid = reportIdFromText(j.report)
            if (rid) uploads.setReport?.(item.id, rid) // remember which report belongs to this video
            save()
            log(`queue: ${item.id} done (attempt ${item.attempts})\n`)
            continue
          }
          problem = `The report was made, but the speech-to-text failed: ${m[1]}`
        } else problem = j.error || 'It failed.'
        item.error = problem.slice(0, 300)
        if (item.attempts < MAX_ATTEMPTS) {
          item.status = 'waiting'
          save()
          log(`queue: ${item.id} failed (attempt ${item.attempts}), will retry: ${problem.slice(0, 120)}\n`)
          await sleep(retryDelayMs)
        } else {
          item.status = 'failed'
          save()
          log(`queue: ${item.id} FAILED for good: ${problem.slice(0, 120)}\n`)
        }
      }
    } finally {
      running = false
    }
  }

  /** Adds finished uploads to the queue (a video that is already waiting or running is not added twice). */
  function add(ids, language = 'en') {
    lang = language === 'ml' ? 'ml' : 'en'
    stopped = false
    let n = 0
    for (const id of ids) {
      if (!uploads.pathOf(id)) continue
      const old = items.find((i) => i.id === id)
      if (old && (old.status === 'waiting' || old.status === 'running')) continue
      if (old) items.splice(items.indexOf(old), 1)
      items.push({ id, name: uploads.list().find((u) => u.id === id)?.name ?? id, status: 'waiting', attempts: 0, error: '', job: '' })
      n++
    }
    save()
    loop()
    return { added: n }
  }

  /** Puts every failed (or stopped) video back in line for 3 fresh attempts. */
  function retryFailed() {
    stopped = false
    let n = 0
    for (const i of items) {
      if (i.status === 'failed' || i.status === 'stopped') {
        i.status = 'waiting'
        i.attempts = 0
        i.error = ''
        n++
      }
    }
    save()
    loop()
    return { retried: n }
  }

  function stop() {
    stopped = true
    if (current) vibe.stop(current)
    for (const i of items) if (i.status === 'waiting') i.status = 'stopped'
    save()
    return { ok: true }
  }

  const clearFinished = () => {
    const before = items.length
    items = items.filter((i) => i.status === 'waiting' || i.status === 'running')
    save()
    return { removed: before - items.length }
  }

  function state() {
    return {
      active: items.some((i) => i.status === 'waiting' || i.status === 'running'),
      items: items.map((i) => {
        const j = i.status === 'running' && i.job ? vibe.job(i.job) : null
        return { id: i.id, name: i.name, status: i.status, attempts: i.attempts, error: i.error, percent: j?.percent ?? 0, progress: j?.progress ?? '', seconds: j?.seconds ?? 0, cpu: i.status === 'running' && i.attempts >= MAX_ATTEMPTS }
      }),
    }
  }

  /** Called when the program starts: carries on with whatever was waiting. */
  const resume = () => {
    if (items.some((i) => i.status === 'waiting')) loop()
  }

  return { add, retryFailed, stop, clearFinished, state, resume }
}
