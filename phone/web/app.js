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
  document.querySelectorAll('.analyze').forEach((b) => (b.disabled = on))
  $('gtest').disabled = on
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
    loadFiles()
    loadExports()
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
        loadExports()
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

// ---- uploads from this phone -------------------------------------------------------------------------------------
const mb = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1048576))} MB`)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let uploading = Promise.resolve()

async function loadFiles() {
  try {
    paintFiles((await api('/api/upload/list')).files)
  } catch {
    // the list is a convenience
  }
}

function paintFiles(files) {
  const box = $('vfiles')
  box.replaceChildren()
  for (const f of files) {
    const row = document.createElement('div')
    row.className = 'rep-row'
    const info = document.createElement('div')
    info.className = 'file-info'
    const name = document.createElement('div')
    name.textContent = f.name
    const small = document.createElement('small')
    small.textContent = f.status === 'done' ? `${mb(f.size)} \u00b7 ${when(f.at)}` : `Unfinished: ${Math.round((100 * f.received) / f.size)}% of ${mb(f.size)}. Choose the same file again to continue.`
    info.append(name, small)
    row.append(info)
    if (f.status === 'done') {
      const go = document.createElement('button')
      go.type = 'button'
      go.className = 'analyze primary'
      go.textContent = 'Analyze'
      go.disabled = Boolean(currentJob)
      go.addEventListener('click', async () => {
        $('vresult').hidden = true
        vSay('Sending to the laptop...')
        try {
          const r = await api('/api/analyze-file', { id: f.id, lang: $('vlang').value })
          $('vbar').value = 0
          $('vstep').textContent = 'Starting'
          follow(r.id)
        } catch (err) {
          vSay(err.message, true)
        }
      })
      row.append(go)
    }
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'del'
    del.textContent = '\u2715'
    del.setAttribute('aria-label', `Delete ${f.name}`)
    del.addEventListener('click', async () => {
      if (!confirm(`Delete this video from the laptop?\n${f.name}`)) return
      try {
        await api('/api/upload/delete', { id: f.id })
        loadFiles()
      } catch (err) {
        vSay(err.message, true)
      }
    })
    row.append(del)
    box.append(row)
  }
}

async function uploadOne(file) {
  const row = document.createElement('div')
  row.className = 'card up'
  const title = document.createElement('div')
  title.textContent = file.name
  const bar = document.createElement('progress')
  bar.max = 100
  bar.value = 0
  const note = document.createElement('p')
  note.className = 'up-note'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'danger small'
  cancel.textContent = 'Cancel'
  row.append(title, bar, note, cancel)
  $('vup').append(row)
  let cancelled = false
  let abort = new AbortController()
  cancel.addEventListener('click', () => {
    cancelled = true
    abort.abort()
  })
  let id = ''
  try {
    const st = await api('/api/upload/start', { name: file.name, size: file.size })
    id = st.id
    let offset = st.received
    const startedAt = Date.now()
    const base = offset
    while (offset < file.size) {
      if (cancelled) throw new Error('Cancelled.')
      const end = Math.min(file.size, offset + st.chunk)
      let sent = false
      for (let attempt = 0; attempt < 10 && !sent; attempt++) {
        try {
          abort = new AbortController()
          const res = await fetch(`/upload/piece?id=${id}&offset=${offset}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, end), signal: abort.signal })
          const data = await res.json().catch(() => ({}))
          if (res.ok || (res.status === 409 && typeof data.received === 'number')) {
            offset = data.received
            sent = true
          } else {
            const e = new Error(data.error || `Error ${res.status}`)
            e.fatal = true
            throw e
          }
        } catch (e) {
          if (cancelled || e.fatal) throw e
          note.textContent = `Connection problem, trying again (${attempt + 1})...`
          await wait(Math.min(15000, 1000 * 2 ** attempt))
          try {
            offset = (await api('/api/upload/status', { id })).received
          } catch {
            // still offline: the next attempt will tell
          }
        }
      }
      if (!sent) throw new Error('The connection kept failing. Choose the same file again to continue.')
      bar.value = (100 * offset) / file.size
      const speed = (offset - base) / Math.max(1, (Date.now() - startedAt) / 1000)
      note.textContent = `${mb(offset)} of ${mb(file.size)} \u00b7 ${(speed / 1048576).toFixed(1)} MB/s`
    }
    note.textContent = 'Uploaded.'
    vSay(`${file.name} is on the laptop.`)
  } catch (err) {
    if (cancelled && id) await api('/api/upload/delete', { id }).catch(() => {})
    vSay(cancelled ? 'Upload cancelled.' : `${file.name}: ${err.message}`, !cancelled)
  }
  row.remove()
  loadFiles()
}

function uploadFiles(list) {
  for (const f of list) uploading = uploading.then(() => uploadOne(f))
}

$('vpick').addEventListener('click', () => $('vfile').click())
$('vfile').addEventListener('change', () => {
  uploadFiles([...$('vfile').files])
  $('vfile').value = ''
})
for (const ev of ['dragover', 'dragenter']) $('vdrop').addEventListener(ev, (e) => e.preventDefault())
$('vdrop').addEventListener('drop', (e) => {
  e.preventDefault()
  uploadFiles([...e.dataTransfer.files])
})

// ---- files the laptop made (graphics test now; edits and exports later) -------------------------------------------
async function loadExports() {
  try {
    paintExports((await api('/api/exports/list')).files)
  } catch {
    // the list is a convenience
  }
}

function paintExports(files) {
  const box = $('vexports')
  box.replaceChildren()
  if (!files.length) {
    const p = document.createElement('p')
    p.className = 'hint'
    p.textContent = 'Nothing yet.'
    box.append(p)
  }
  for (const f of files) {
    const url = `/export/${encodeURIComponent(f.name)}?k=${encodeURIComponent(key)}`
    const card = document.createElement('div')
    card.className = 'card export'
    const info = document.createElement('div')
    info.className = 'file-info plain'
    const name = document.createElement('div')
    name.textContent = f.name
    const small = document.createElement('small')
    small.textContent = `${mb(f.size)} \u00b7 ${when(f.at)}`
    info.append(name, small)
    const row = document.createElement('div')
    row.className = 'row'
    const play = document.createElement('button')
    play.type = 'button'
    play.textContent = 'Play'
    let video = null
    play.addEventListener('click', () => {
      if (video) {
        video.pause()
        video.remove()
        video = null
        play.textContent = 'Play'
        return
      }
      video = document.createElement('video')
      video.className = 'player'
      video.controls = true
      video.playsInline = true
      video.preload = 'metadata'
      video.src = url
      card.append(video)
      video.play().catch(() => {})
      play.textContent = 'Hide'
    })
    const dl = document.createElement('a')
    dl.className = 'btn'
    dl.textContent = 'Download'
    dl.href = `${url}&dl=1`
    dl.setAttribute('download', f.name)
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'danger'
    del.textContent = '\u2715'
    del.setAttribute('aria-label', `Delete ${f.name}`)
    del.addEventListener('click', async () => {
      if (!confirm(`Delete this file from the laptop?\n${f.name}`)) return
      try {
        await api('/api/exports/delete', { name: f.name })
        loadExports()
      } catch (err) {
        vSay(err.message, true)
      }
    })
    row.append(play, dl, del)
    card.append(info, row)
    box.append(card)
  }
}

$('gtest').addEventListener('click', async () => {
  $('vresult').hidden = true
  vSay('Sending to the laptop...')
  try {
    const r = await api('/api/graphics-test')
    $('vbar').value = 0
    $('vstep').textContent = 'Starting'
    follow(r.id)
  } catch (err) {
    vSay(err.message, true)
  }
})

if (key) vLoad()
else vSay('Open the pairing link from your laptop (run Pair-Phone.cmd and scan the QR code).', true)
