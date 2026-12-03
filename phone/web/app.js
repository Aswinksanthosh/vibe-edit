'use strict'
// Core of the page. The other scripts (upload, links, graphics, projects) share these names: key, $, api, mb, when,
// vSay, showReport, follow, afterJob, registerTab. The pairing key lives in the address (?k=KEY) and is sent in a header.
const key = new URLSearchParams(location.search).get('k') || ''
const $ = (id) => document.getElementById(id)
if (key) $('pprog').href = `progress.html?k=${encodeURIComponent(key)}`
if (key) $('manifest').href = `manifest.webmanifest?k=${encodeURIComponent(key)}`

async function api(path, body = {}) {
  let res
  try {
    res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) })
  } catch {
    throw new Error('The laptop did not answer. Check that it is on, Tailscale is connected on your phone, and try again in a few seconds.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const e = new Error(data.error || `Error ${res.status}`)
    e.details = data.errors // a list of problems (for example in a pasted plan)
    throw e
  }
  return data
}

const mb = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1048576))} MB`)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function when(ms) {
  const m = Math.round((Date.now() - ms) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  return m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}

function vSay(text, bad = false) {
  $('vstatus').textContent = text
  $('vstatus').className = bad ? 'bad' : ''
  // a lost connection always comes with a Retry button that picks the running video up again
  if (bad && /did not answer/.test(text) && currentJob) {
    const id = currentJob
    showRetry(() => follow(id))
  }
}

function showReport(text) {
  $('vout').textContent = text
  $('vout').classList.add('collapsed') // a short look first; "Show all" opens the whole report
  $('vexpand').textContent = 'Show all'
  $('vresult').hidden = false
  $('vresult').scrollIntoView({ block: 'start' })
}

// ---- tabs: buttons carry data-tab="name", panels have id="tab-name" -----------------------------------------------
const tabLoaders = new Map()
const tabsOpened = new Set()
const registerTab = (name, onFirstOpen) => tabLoaders.set(name, onFirstOpen)

function showTab(name) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)))
  document.querySelectorAll('[id^="tab-"]').forEach((p) => (p.hidden = p.id !== `tab-${name}`))
  if (!tabsOpened.has(name)) {
    tabsOpened.add(name)
    tabLoaders.get(name)?.()
  }
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)))

// ---- one analysis job at a time, shown in the shared progress card ------------------------------------------------
const afterJob = [] // functions run after any job ends (to refresh lists)
let currentJob = ''
let stopQueue = false

function setBusy(on) {
  $('vrun').hidden = !on
  $('vstop').disabled = false
  document.querySelectorAll('[data-busy]').forEach((b) => (b.disabled = on))
  if (!on) currentJob = ''
}

let pendingRetry = null
function showRetry(fn) {
  pendingRetry = fn
  $('vretry').hidden = false
  $('vretry').onclick = () => {
    $('vretry').hidden = true
    pendingRetry = null
    fn()
  }
}
// coming back to the page (for example after another app) tries again by itself
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && pendingRetry) $('vretry').click()
})

/** Follows a job until it ends. Resolves with the final job object, or null if contact was lost. */
async function follow(id) {
  currentJob = id
  setBusy(true)
  $('vretry').hidden = true
  let last = null
  try {
    for (;;) {
      const j = await api('/api/job', { id })
      last = j
      if (j.status === 'running') {
        $('vbar').value = j.percent
        $('vstep').textContent = `${j.progress}${j.percent ? ` · ${j.percent}%` : ''} · ${j.seconds}s`
        await wait(1500)
        continue
      }
      break
    }
  } catch (err) {
    vSay(`${err.message} (the laptop may still be working)`, true)
    showRetry(() => follow(id))
    last = null
  }
  setBusy(false)
  for (const fn of afterJob) fn(last)
  return last
}

/** Shows how a finished job went (used when a single job was started). */
function reportJob(j) {
  if (!j) return
  if (j.status === 'done') {
    vSay('Done.')
    showReport(j.report)
  } else vSay(j.status === 'stopped' ? 'Stopped.' : j.error || 'Failed.', j.status !== 'stopped')
}

$('vstop').addEventListener('click', async () => {
  $('vstop').disabled = true
  $('vstep').textContent = 'Stopping...'
  stopQueue = true
  try {
    await api('/api/stop', { id: currentJob })
  } catch (err) {
    vSay(err.message, true)
    $('vstop').disabled = false
  }
})

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the older way
  }
  const ta = document.createElement('textarea')
  ta.className = 'offscreen'
  ta.value = text
  document.body.append(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  return ok
}

$('vexpand').addEventListener('click', () => {
  const closed = $('vout').classList.toggle('collapsed')
  $('vexpand').textContent = closed ? 'Show all' : 'Show less'
})
$('vclose').addEventListener('click', () => {
  $('vresult').hidden = true
})
$('vcopy').addEventListener('click', async () => {
  const ok = await copyText($('vout').textContent)
  vSay(ok ? 'Copied. Paste it into your Claude chat.' : 'Could not copy automatically: touch and hold the text to select it.', !ok)
})

if (!key) vSay('Open the pairing link from your laptop (run Pair-Phone.cmd and scan the QR code).', true)

// the progress block sticks to the top; the jump bar of a project sticks right under it
if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--stick', `${$('vstick').offsetHeight}px`)).observe($('vstick'))
