'use strict'
// The pairing key lives in the address (?k=KEY), like the RemotePc page; it is sent in a header, never stored.
const key = new URLSearchParams(location.search).get('k') || ''
const $ = (id) => document.getElementById(id)
if (key) $('manifest').href = `manifest.webmanifest?k=${encodeURIComponent(key)}`

async function api(path, body = {}) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`)
  return data
}

const vstatus = $('vstatus')
let polling = false
let currentJob = ''

function vSay(text, bad = false) {
  vstatus.textContent = text
  vstatus.className = bad ? 'bad' : ''
}

function showReport(text) {
  $('vout').textContent = text
  $('vresult').hidden = false
  $('vresult').scrollIntoView({ block: 'start' })
}

function when(ms) {
  const m = Math.round((Date.now() - ms) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  return m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}

function setRunning(on) {
  $('vrun').hidden = !on
  $('vgo').disabled = on
  $('vurl').disabled = on
  $('vlang').disabled = on
  $('vstop').disabled = false
  if (!on) currentJob = ''
}

function paintReports(list) {
  const box = $('vreports')
  box.replaceChildren()
  $('vclear').hidden = list.length === 0
  if (!list.length) {
    const p = document.createElement('p')
    p.className = 'hint'
    p.textContent = 'None yet.'
    box.append(p)
  }
  for (const r of list) {
    const row = document.createElement('div')
    row.className = 'rep-row'
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'rep'
    open.append(document.createTextNode(r.title))
    const small = document.createElement('small')
    small.textContent = when(r.at)
    open.append(small)
    open.addEventListener('click', async () => {
      try {
        showReport((await api('/api/report', { id: r.id })).report)
      } catch (err) {
        vSay(err.message, true)
      }
    })
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'del'
    del.textContent = '✕'
    del.setAttribute('aria-label', `Delete report ${r.title}`)
    del.addEventListener('click', async () => {
      if (!confirm(`Delete this report?\n${r.title}`)) return
      try {
        await api('/api/delete', { id: r.id })
        $('vresult').hidden = true
        paintReports((await api('/api/state')).reports)
      } catch (err) {
        vSay(err.message, true)
      }
    })
    row.append(open, del)
    box.append(row)
  }
}

async function vLoad() {
  try {
    const s = await api('/api/state')
    paintReports(s.reports)
    if (!s.available) vSay('vibe-edit was not found next to the other projects. Clone it into the same folder and run its Install.cmd.', true)
    else if (s.running) follow(s.running.id)
  } catch (err) {
    vSay(err.message, true)
  }
}

async function follow(id) {
  if (polling) return
  polling = true
  currentJob = id
  setRunning(true)
  try {
    for (;;) {
      const j = await api('/api/job', { id })
      if (j.status === 'running') {
        $('vbar').value = j.percent
        $('vstep').textContent = `${j.progress}${j.percent ? ` · ${j.percent}%` : ''} · ${j.seconds}s`
        vSay('')
        await new Promise((r) => setTimeout(r, 1500))
        continue
      }
      if (j.status === 'done') {
        vSay('Done.')
        showReport(j.report)
        paintReports((await api('/api/state')).reports)
      } else vSay(j.status === 'stopped' ? 'Stopped.' : j.error || 'Failed.', j.status !== 'stopped')
      break
    }
  } catch (err) {
    vSay(`${err.message} (the laptop may still be working: reopen this page in a minute)`, true)
  }
  polling = false
  setRunning(false)
}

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

$('vgo').addEventListener('click', async () => {
  const url = $('vurl').value.trim()
  if (!url) return vSay('Paste a video link first.', true)
  $('vresult').hidden = true
  vSay('Sending to the laptop...')
  try {
    const r = await api('/api/analyze', { url, lang: $('vlang').value })
    $('vbar').value = 0
    $('vstep').textContent = 'Starting'
    follow(r.id)
  } catch (err) {
    vSay(err.message, true)
  }
})
$('vstop').addEventListener('click', async () => {
  $('vstop').disabled = true
  $('vstep').textContent = 'Stopping...'
  try {
    await api('/api/stop', { id: currentJob })
  } catch (err) {
    vSay(err.message, true)
    $('vstop').disabled = false
  }
})
$('vclear').addEventListener('click', async () => {
  if (!confirm('Delete ALL earlier reports, with their downloaded videos and transcripts?')) return
  try {
    const r = await api('/api/clear')
    vSay(`Deleted ${r.removed} report${r.removed === 1 ? '' : 's'}.`)
    $('vresult').hidden = true
    paintReports((await api('/api/state')).reports)
  } catch (err) {
    vSay(err.message, true)
  }
})
$('vcopy').addEventListener('click', async () => {
  const ok = await copyText($('vout').textContent)
  vSay(ok ? 'Copied. Paste it into your Claude chat.' : 'Could not copy automatically: touch and hold the text to select it.', !ok)
})

if (key) vLoad()
else vSay('Open the pairing link from your laptop (run Pair-Phone.cmd and scan the QR code).', true)
