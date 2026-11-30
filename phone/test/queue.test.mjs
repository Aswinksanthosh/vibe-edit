import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createAuth } from '../src/auth.mjs'
import { normalizeConfig } from '../src/config.mjs'
import { MAX_ATTEMPTS, TRANSCRIPT_FAILED, createQueue } from '../src/queue.mjs'
import { createApp } from '../src/server.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'q-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 4000) {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return
    await wait(5)
  }
  throw new Error('timed out')
}
const OK = '# T\nTranscript:\n[0:00] hello\n'

/** A pretend analyzer. `script` decides what each call does: a job result, or { busy: true } for "something else is running". */
function fakes(script, names = ['a', 'b', 'c']) {
  const calls = []
  const jobs = new Map()
  let active = 0
  let maxActive = 0
  const vibe = {
    startFile(file, title, lang, opts = {}) {
      const n = calls.length
      calls.push({ file, title, lang, cpu: Boolean(opts.cpu) })
      const step = typeof script === 'function' ? script(n, title, opts) : script[n] ?? { status: 'done', report: OK }
      if (step.busy) return { error: 'Another video is being analysed.', busy: 'x' }
      if (step.startError) return { error: step.startError }
      const id = `job${n}`
      active++
      maxActive = Math.max(maxActive, active)
      jobs.set(id, { status: 'running', percent: 40, progress: 'Transcribing the speech', seconds: 3, report: '', error: '' })
      setTimeout(() => {
        active--
        if (!step.hang) jobs.set(id, { ...jobs.get(id), status: step.status, report: step.report ?? '', error: step.error ?? '' })
      }, step.ms ?? 5)
      return { id }
    },
    job: (id) => jobs.get(id) ?? null,
    stop(id) {
      const j = jobs.get(id)
      if (j && j.status === 'running') jobs.set(id, { ...j, status: 'stopped', error: 'Stopped.' })
      active = Math.max(0, active - 1)
      return true
    },
  }
  const files = new Map(names.map((n, i) => [`${String(i).repeat(12)}`, n]))
  const uploads = {
    pathOf: (id) => (files.has(id) ? `/raw/${id}.mp4` : null),
    titleOf: (id) => files.get(id) ?? '',
    list: () => [...files].map(([id, name]) => ({ id, name: `${name}.mp4` })),
  }
  return { vibe, uploads, calls, ids: [...files.keys()], files, maxActive: () => maxActive }
}
const mk = (f, extra = {}) => createQueue({ vibe: f.vibe, uploads: f.uploads, statePath: join(tmp(), 'q.json'), retryDelayMs: 1, busyDelayMs: 1, ...extra })
const statuses = (q) => q.state().items.map((i) => i.status)

describe('analysis queue', () => {
  test('analyses the videos one after another, never two at once', async () => {
    const f = fakes([])
    const q = mk(f)
    assert.deepEqual(q.add(f.ids, 'en'), { added: 3 })
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['done', 'done', 'done'])
    assert.deepEqual(f.calls.map((c) => c.title), ['a', 'b', 'c'])
    assert.equal(f.maxActive(), 1)
    assert.ok(f.calls.every((c) => c.cpu === false && c.lang === 'en'))
  })
  test('a failure is retried, and the rest of the queue is not held up', async () => {
    const f = fakes([{ status: 'error', error: 'CUDA out of memory' }, { status: 'done', report: OK }, { status: 'done', report: OK }, { status: 'done', report: OK }])
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['done', 'done', 'done'])
    assert.deepEqual(q.state().items.map((i) => i.attempts), [2, 1, 1])
    assert.deepEqual(f.calls.map((c) => c.title), ['a', 'a', 'b', 'c'])
  })
  test('three failures in a row: it gives up on that video, shows why, and the LAST try is CPU-only', async () => {
    const f = fakes((n, title) => (title === 'a' ? { status: 'error', error: `boom ${n}` } : { status: 'done', report: OK }))
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['failed', 'done', 'done'])
    const a = q.state().items[0]
    assert.equal(a.attempts, MAX_ATTEMPTS)
    assert.match(a.error, /boom/)
    assert.deepEqual(f.calls.filter((c) => c.title === 'a').map((c) => c.cpu), [false, false, true])
  })
  test('a job that "finished" but whose transcript failed is retried; a deliberate skip or a silent video is not', async () => {
    const bad = '# T\nTranscript: not available (transcription failed: open() got an unexpected keyword argument)\n'
    const f = fakes([{ status: 'done', report: bad }, { status: 'done', report: OK }, { status: 'done', report: '# T\nTranscript: not available (skipped with --no-transcript)\n' }, { status: 'done', report: '# T\nTranscript: not available (video has no audio)\n' }])
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['done', 'done', 'done'])
    assert.deepEqual(q.state().items.map((i) => i.attempts), [2, 1, 1])
    assert.match(TRANSCRIPT_FAILED.exec(bad)[1], /transcription failed/)
    assert.equal(TRANSCRIPT_FAILED.test('Transcript: not available (skipped with --no-transcript)'), false)
    assert.equal(TRANSCRIPT_FAILED.test('Transcript:\n[0:00] hi'), false)
  })
  test('a transcript that fails every time ends as failed, with the reason', async () => {
    const bad = '# T\nTranscript: not available (faster-whisper is not installed (run Install.cmd))\n'
    const f = fakes(() => ({ status: 'done', report: bad }), ['a'])
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => !q.state().active)
    const a = q.state().items[0]
    assert.equal(a.status, 'failed')
    assert.match(a.error, /speech-to-text failed.*not installed/)
    assert.equal(f.calls.length, MAX_ATTEMPTS)
  })
  test('when something else is being analysed it waits its turn, and that does not use up an attempt', async () => {
    const f = fakes([{ busy: true }, { busy: true }, { status: 'done', report: OK }], ['a'])
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => !q.state().active)
    assert.equal(q.state().items[0].status, 'done')
    assert.equal(q.state().items[0].attempts, 1)
    assert.equal(f.calls.length, 3)
  })
  test('a video that cannot be started fails right away, without retries', async () => {
    const f = fakes([{ startError: 'vibe-edit was not found' }], ['a'])
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => !q.state().active)
    assert.equal(q.state().items[0].status, 'failed')
    assert.match(q.state().items[0].error, /not found/)
    assert.equal(f.calls.length, 1)
  })
  test('a video deleted while it waits its turn fails with a clear reason, and the others carry on', async () => {
    const f = fakes((n) => ({ status: 'done', report: OK, ms: 40 }))
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => statuses(q)[0] === 'running')
    f.files.delete(f.ids[1]) // deleted from the project while the first one is being analysed
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['done', 'failed', 'done'])
    assert.match(q.state().items[1].error, /gone/)
    assert.equal(f.calls.length, 2)
  })
  test('stop ends the running video and the waiting ones; "retry failed" puts them back with fresh attempts', async () => {
    const f = fakes((n) => (n === 0 ? { hang: true } : { status: 'done', report: OK }))
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => statuses(q)[0] === 'running')
    assert.equal(q.state().items[0].percent, 40)
    q.stop()
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['stopped', 'stopped', 'stopped'])
    assert.deepEqual(q.retryFailed(), { retried: 3 })
    await until(() => !q.state().active)
    assert.deepEqual(statuses(q), ['done', 'done', 'done'])
    assert.deepEqual(q.state().items.map((i) => i.attempts), [1, 1, 1])
  })
  test('adding more while it works queues them; a video already waiting is not added twice', async () => {
    const f = fakes((n) => ({ status: 'done', report: OK, ms: 40 }))
    const q = mk(f)
    q.add([f.ids[0], f.ids[1]], 'en')
    assert.deepEqual(q.add([f.ids[1], f.ids[2]], 'en'), { added: 1 })
    await until(() => !q.state().active)
    assert.equal(q.state().items.length, 3)
    assert.equal(f.calls.length, 3)
  })
  test('clear removes only the finished ones', async () => {
    const f = fakes((n) => (n === 0 ? { status: 'done', report: OK } : { status: 'done', report: OK, ms: 200 }))
    const q = mk(f)
    q.add(f.ids, 'en')
    await until(() => statuses(q)[0] === 'done')
    const r = q.clearFinished()
    assert.equal(r.removed, 1)
    assert.equal(q.state().items.length, 2)
    await until(() => !q.state().active)
  })
  test('the list is saved: after a restart it carries on with what was waiting (even a video that was mid-way)', async () => {
    const f = fakes((n) => (n === 0 ? { hang: true } : { status: 'done', report: OK }))
    const statePath = join(tmp(), 'q.json')
    const q1 = createQueue({ vibe: f.vibe, uploads: f.uploads, statePath, retryDelayMs: 1, busyDelayMs: 1 })
    q1.add(f.ids, 'en')
    await until(() => statuses(q1)[0] === 'running')
    const saved = JSON.parse(readFileSync(statePath, 'utf8'))
    assert.deepEqual(saved.items.map((i) => i.status), ['running', 'waiting', 'waiting'])
    // the program restarts: a new queue reads the file
    const f2 = fakes([])
    const q2 = createQueue({ vibe: f2.vibe, uploads: f2.uploads, statePath, retryDelayMs: 1, busyDelayMs: 1 })
    assert.deepEqual(statuses(q2), ['waiting', 'waiting', 'waiting'], 'the cut-off one is tried again')
    q2.resume()
    await until(() => !q2.state().active)
    assert.deepEqual(statuses(q2), ['done', 'done', 'done'])
    q1.stop()
  })
  test('a broken or foreign state file is ignored', () => {
    const statePath = join(tmp(), 'q.json')
    writeFileSync(statePath, '{"items": [{"nope": 1}, null, "x"]}')
    const f = fakes([])
    assert.deepEqual(createQueue({ vibe: f.vibe, uploads: f.uploads, statePath }).state().items, [])
    writeFileSync(statePath, 'not json')
    assert.deepEqual(createQueue({ vibe: f.vibe, uploads: f.uploads, statePath }).state().items, [])
  })
  test('Malayalam is passed on, anything else means English', async () => {
    const f = fakes([])
    const q = mk(f)
    q.add([f.ids[0]], 'ml')
    await until(() => !q.state().active)
    q.add([f.ids[1]], 'fr')
    await until(() => !q.state().active)
    assert.deepEqual(f.calls.map((c) => c.lang), ['ml', 'en'])
  })
})

describe('queue api', () => {
  let server, port, key, f, q
  before(async () => {
    const base = tmp()
    writeFileSync(join(base, 'vibe.py'), '')
    const auth = createAuth({ file: join(base, 'p.json') })
    key = auth.add('t').key
    f = fakes([])
    q = mk(f)
    server = createApp({ config: normalizeConfig({ allow: ['loopback'] }), auth, vibe: { available: () => true, running: () => null, reports: () => [], job: () => null }, uploads: f.uploads, queue: q })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    port = server.address().port
  })
  after(() => server.close())
  const api = (path, b = {}, k = key) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(b) })

  test('needs a paired phone', async () => {
    for (const p of ['/api/queue/start', '/api/queue/state', '/api/queue/retry', '/api/queue/stop', '/api/queue/clear']) assert.equal((await api(p, {}, '')).status, 401, p)
  })
  test('bad id lists are refused; a good list runs, shows state, and can be cleared', async () => {
    for (const ids of [[], 'x', ['../x'], [1], new Array(60).fill('a'.repeat(12))]) assert.equal((await api('/api/queue/start', { ids })).status, 400, JSON.stringify(ids).slice(0, 30))
    assert.deepEqual(await (await api('/api/queue/start', { ids: f.ids, lang: 'en' })).json(), { added: 3 })
    await until(async () => (await (await api('/api/queue/state')).json()).active === false)
    const st = await (await api('/api/queue/state')).json()
    assert.deepEqual(st.items.map((i) => [i.name, i.status]), [['a.mp4', 'done'], ['b.mp4', 'done'], ['c.mp4', 'done']])
    assert.deepEqual(await (await api('/api/queue/clear')).json(), { removed: 3 })
    assert.deepEqual(await (await api('/api/queue/retry')).json(), { retried: 0 })
    assert.deepEqual(await (await api('/api/queue/stop')).json(), { ok: true })
  })
})
