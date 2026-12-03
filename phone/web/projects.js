'use strict'
// The Projects tab: create projects, add videos (from the laptop or the phone), select videos and analyse / move / delete.
// Nothing is analysed automatically. Shares app.js names (api, $, mb, when, vSay, follow, afterJob ...) and upload.js.
const FORMAT_TEXT = { vertical: '9:16 vertical', horizontal: '16:9 horizontal', square: '1:1 square' }
let projects = []
let unsorted = 0
let cur = null // { id, name, format, unsorted? }
let clips = []
let selecting = false
const selected = new Set()
let libFiles = []
const libSel = new Set()

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const showView = (v) => {
  $('p-home').hidden = v !== 'home'
  $('p-project').hidden = v !== 'project'
}

// ---- home: the list of projects ------------------------------------------------------------------------------------
async function loadProjects() {
  try {
    const d = await api('/api/projects/list')
    projects = d.projects
    unsorted = d.unsorted
    paintProjects()
  } catch (err) {
    vSay(err.message, true)
  }
}

function card(title, sub, onClick) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'proj-card'
  const t = document.createElement('span')
  t.className = 'pc-title'
  t.textContent = title
  const s = document.createElement('small')
  s.textContent = sub
  b.append(t, s)
  b.addEventListener('click', onClick)
  return b
}

function paintProjects() {
  const box = $('plist')
  box.replaceChildren()
  if (unsorted > 0) box.append(card('Unsorted videos', `${plural(unsorted, 'video')} not in a project yet. Select them to move them into a project.`, () => openProject({ id: '', name: 'Unsorted videos', unsorted: true })))
  for (const p of projects) box.append(card(p.name, `${FORMAT_TEXT[p.format] ?? p.format} · ${plural(p.count, 'video')}`, () => openProject(p)))
  if (!projects.length && !unsorted) {
    const hint = document.createElement('p')
    hint.className = 'hint'
    hint.textContent = 'No projects yet. Tap Create project to start.'
    box.append(hint)
  }
}

$('pnew').addEventListener('click', () => {
  $('pform').hidden = false
  $('pnew').hidden = true
  $('pname').value = ''
  $('pname').focus()
})
$('pcancel').addEventListener('click', () => {
  $('pform').hidden = true
  $('pnew').hidden = false
})
$('pform').addEventListener('submit', async (e) => {
  e.preventDefault()
  try {
    const r = await api('/api/projects/create', { name: $('pname').value, format: $('pformat').value })
    $('pform').hidden = true
    $('pnew').hidden = false
    vSay(`Project "${r.project.name}" created. Tap Add video.`)
    await loadProjects()
    openProject({ ...r.project, count: 0 })
  } catch (err) {
    vSay(err.message, true)
  }
})

// ---- a project: its videos -----------------------------------------------------------------------------------------
async function openProject(p) {
  cur = p
  setSelecting(false)
  closeAdd()
  $('ptitle').textContent = p.unsorted ? p.name : `${p.name} · ${FORMAT_TEXT[p.format] ?? ''}`
  $('padd').hidden = Boolean(p.unsorted)
  try {
    $('pgoal').value = localStorage.getItem(`vibe-goal-${p.id}`) || ''
    $('plantext').value = localStorage.getItem(`vibe-plan-${p.id}`) || ''
  } catch {
    $('pgoal').value = ''
    $('plantext').value = ''
  }
  renderPlanLines()
  $('pfoot').hidden = Boolean(p.unsorted)
  $('planshape').value = ['vertical', 'horizontal', 'square'].includes(p.format) ? p.format : 'vertical' // the project's own shape, change it here for one video
  showView('project')
  await loadClips()
}

async function loadClips() {
  try {
    clips = (await api('/api/upload/list', { project: cur.id })).files
    paintClips()
    loadShots()
    loadProjectExports()
  } catch (err) {
    vSay(err.message, true)
  }
}

function paintClips() {
  const box = $('pclips')
  box.replaceChildren()
  $('pcopy').hidden = !clips.some((c) => c.status === 'done')
  $('pplan').hidden = $('pcopy').hidden || Boolean(cur?.unsorted)
  $('pshots').hidden = $('pplan').hidden
  if (!clips.length) {
    const p = document.createElement('p')
    p.className = 'hint'
    p.textContent = cur.unsorted ? 'Nothing unsorted.' : 'No videos yet. Tap Add video.'
    box.append(p)
  }
  for (const c of clips) {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = `clip-row${selected.has(c.id) ? ' on' : ''}`
    if (selecting) {
      const boxEl = document.createElement('span')
      boxEl.className = 'check'
      boxEl.textContent = selected.has(c.id) ? '✓' : ''
      row.append(boxEl)
    }
    const text = document.createElement('span')
    text.className = 'clip-text'
    const name = document.createElement('span')
    name.textContent = c.name
    const small = document.createElement('small')
    small.textContent = c.status === 'done' ? `${mb(c.size)} · ${c.source === 'laptop' ? 'from the laptop' : 'from the phone'} · ${when(c.at)} · ${c.analyzed ? 'analyzed ✓' : 'not analyzed'}` : `Unfinished upload: ${Math.round((100 * c.received) / c.size)}%. Choose the same file again to continue.`
    text.append(name, small)
    row.append(text)
    row.addEventListener('click', async () => {
      if (!selecting) {
        // Outside select mode a tap shows this video's report (with the Copy report button), if it has one.
        if (c.status !== 'done') return
        try {
          showReport((await api('/api/upload/report', { id: c.id })).report)
        } catch {
          vSay(`${c.name} has not been analyzed yet. Tap Select, tick it and tap Analyze.`)
        }
        return
      }
      if (selected.has(c.id)) selected.delete(c.id)
      else selected.add(c.id)
      paintClips()
      updateBar()
    })
    box.append(row)
  }
  updateBar()
}

// ---- select mode ---------------------------------------------------------------------------------------------------
function setSelecting(on) {
  selecting = on
  selected.clear()
  $('pbar').hidden = !on
  $('psel').textContent = on ? 'Done' : 'Select'
  if (on) fillMoveTargets()
  paintClips()
}

function fillMoveTargets() {
  const sel = $('pmove')
  sel.replaceChildren()
  const first = document.createElement('option')
  first.value = ''
  first.textContent = 'Unsorted'
  if (cur && !cur.unsorted) sel.append(first)
  for (const p of projects) {
    if (cur && p.id === cur.id) continue
    const o = document.createElement('option')
    o.value = p.id
    o.textContent = p.name
    sel.append(o)
  }
  if (!sel.children.length) {
    const o = document.createElement('option')
    o.textContent = 'No other project'
    o.value = '-'
    sel.append(o)
  }
}

function updateBar() {
  const n = selected.size
  $('pcount').textContent = `${n} selected`
  const done = clips.filter((c) => selected.has(c.id) && c.status === 'done').length
  $('panalyze').disabled = done === 0
  $('pmovego').disabled = n === 0 || $('pmove').value === '-'
  $('pdelete').disabled = n === 0
}

$('psel').addEventListener('click', () => setSelecting(!selecting))
$('pcancelsel').addEventListener('click', () => setSelecting(false))
$('pall').addEventListener('click', () => {
  if (selected.size === clips.length) selected.clear()
  else clips.forEach((c) => selected.add(c.id))
  paintClips()
})
$('pmove').addEventListener('change', updateBar)

$('pmovego').addEventListener('click', async () => {
  const target = $('pmove').value
  try {
    const r = await api('/api/upload/assign', { ids: [...selected], project: target })
    vSay(`Moved ${plural(r.moved, 'video')}.`)
    setSelecting(false)
    await Promise.all([loadClips(), loadProjects()])
  } catch (err) {
    vSay(err.message, true)
  }
})

$('pdelete').addEventListener('click', async () => {
  const n = selected.size
  if (!confirm(`Delete ${plural(n, 'video')} from the laptop? Originals you added from your laptop folders are not touched.`)) return
  try {
    const r = await api('/api/upload/delete-many', { ids: [...selected] })
    vSay(`Deleted ${plural(r.deleted, 'video')}.`)
    setSelecting(false)
    await Promise.all([loadClips(), loadProjects()])
  } catch (err) {
    vSay(err.message, true)
  }
})

// ---- analysis queue: lives on the laptop, so it carries on when this page is closed or the phone sleeps ----------------
let queueTimer = 0

function paintQueue(q) {
  const items = q.items
  $('qpanel').hidden = items.length === 0
  if (!items.length) return
  const done = items.filter((i) => i.status === 'done').length
  $('qtitle').textContent = q.active ? `Analyzing: ${done} of ${items.length} done` : `Analysis: ${done} of ${items.length} done`
  $('qretry').hidden = !items.some((i) => i.status === 'failed' || i.status === 'stopped')
  $('qstop').hidden = !q.active
  $('qclear').hidden = items.some((i) => i.status === 'waiting' || i.status === 'running') && items.every((i) => i.status === 'waiting' || i.status === 'running')
  const ul = $('qlist')
  ul.replaceChildren()
  for (const i of items) {
    const li = document.createElement('li')
    li.className = { done: 'ok', running: 'run', waiting: 'wait', failed: 'bad', stopped: 'skip' }[i.status] ?? 'wait'
    li.append(document.createTextNode(i.name))
    const note = []
    if (i.status === 'running') {
      note.push(`${i.progress || 'Starting'}${i.percent ? ` \u00b7 ${i.percent}%` : ''}`)
      if (i.attempts > 1) note.push(`attempt ${i.attempts} of 3${i.cpu ? ', CPU only' : ''}`)
    } else if (i.status === 'waiting') note.push(i.attempts > 0 ? `Failed (attempt ${i.attempts} of 3), trying again soon. ${i.error}` : 'Waiting')
    else if (i.status === 'failed') note.push(`Gave up after ${i.attempts} attempts. ${i.error}`)
    else if (i.status === 'stopped') note.push('Stopped')
    if (note.length) {
      const small = document.createElement('small')
      small.textContent = note.join(' \u00b7 ')
      li.append(small)
    }
    if (i.status === 'running') {
      const bar = document.createElement('progress')
      bar.max = 100
      bar.value = i.percent
      li.append(bar)
    }
    ul.append(li)
  }
}

async function refreshQueue() {
  try {
    const q = await api('/api/queue/state')
    paintQueue(q)
    return q
  } catch {
    return null // the laptop may be busy or briefly out of reach: try again next time
  }
}

function watchQueue() {
  clearInterval(queueTimer)
  queueTimer = setInterval(async () => {
    const q = await refreshQueue()
    if (q && !q.active) {
      clearInterval(queueTimer)
      if (!$('p-project').hidden) loadClips()
      const failed = q.items.filter((i) => i.status === 'failed').length
      vSay(failed ? `Analysis finished. ${failed} video${failed === 1 ? '' : 's'} failed (see the list). Tap Retry failed to try again.` : 'Analysis finished. The reports are under Links, Earlier reports.', failed > 0)
    }
  }, 2000)
}

$('panalyze').addEventListener('click', async () => {
  const ids = clips.filter((c) => selected.has(c.id) && c.status === 'done').map((c) => c.id)
  if (!ids.length) return vSay('Select finished videos to analyze.', true)
  try {
    const r = await api('/api/queue/start', { ids, lang: $('alang').value })
    vSay(r.added ? `${plural(r.added, 'video')} added to the analysis queue. It keeps running on the laptop even if you close this page.` : 'Those videos are already in the queue.')
    setSelecting(false)
    await refreshQueue()
    watchQueue()
  } catch (err) {
    vSay(err.message, true)
  }
})
$('qretry').addEventListener('click', async () => {
  try {
    const r = await api('/api/queue/retry')
    vSay(`${plural(r.retried, 'video')} put back in line.`)
    await refreshQueue()
    watchQueue()
  } catch (err) {
    vSay(err.message, true)
  }
})
$('qstop').addEventListener('click', async () => {
  try {
    await api('/api/queue/stop')
    vSay('Stopped.')
    await refreshQueue()
  } catch (err) {
    vSay(err.message, true)
  }
})
$('qclear').addEventListener('click', async () => {
  try {
    await api('/api/queue/clear')
    await refreshQueue()
  } catch (err) {
    vSay(err.message, true)
  }
})
// If the laptop is already working through a queue (started earlier), show it and keep watching.
if (key) refreshQueue().then((q) => q && q.active && watchQueue())

// ---- add video: from the laptop, or from the phone -----------------------------------------------------------------
function closeAdd() {
  $('padd-panel').hidden = true
  libSel.clear()
}

function paintLibrary() {
  const q = $('plibsearch').value.trim().toLowerCase()
  const box = $('plib')
  box.replaceChildren()
  const shown = libFiles.filter((f) => !q || f.name.toLowerCase().includes(q))
  if (!shown.length) {
    const p = document.createElement('p')
    p.className = 'hint'
    p.textContent = libFiles.length ? 'No video matches that name.' : 'No videos in the folder yet. Copy some there, then tap Refresh.'
    box.append(p)
  }
  for (const f of shown) {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = `clip-row${libSel.has(f.id) ? ' on' : ''}${f.added ? ' added' : ''}`
    row.disabled = Boolean(f.added)
    const boxEl = document.createElement('span')
    boxEl.className = 'check'
    boxEl.textContent = f.added || libSel.has(f.id) ? '✓' : ''
    const text = document.createElement('span')
    text.className = 'clip-text'
    const name = document.createElement('span')
    name.textContent = f.name
    const small = document.createElement('small')
    small.textContent = `${f.added ? 'Already in this project · ' : ''}${f.folder === 'Project folder' ? '' : `${f.folder} · `}${mb(f.size)} · ${when(f.at)}`
    text.append(name, small)
    row.append(boxEl, text)
    row.addEventListener('click', () => {
      if (libSel.has(f.id)) libSel.delete(f.id)
      else libSel.add(f.id)
      paintLibrary()
    })
    box.append(row)
  }
  $('plibadd').disabled = libSel.size === 0
  $('plibadd').textContent = libSel.size ? `Add ${plural(libSel.size, 'video')}` : 'Add selected'
}

async function loadLibrary() {
  $('plibinfo').textContent = 'Looking in the folder...'
  try {
    const d = await api('/api/library/list', { project: cur.id })
    libFiles = d.files
    libSel.clear()
    $('plibwhere').textContent = d.where
    const fresh = d.files.filter((f) => !f.added).length
    $('plibinfo').textContent = d.files.length ? `${plural(d.files.length, 'video')} in the folder, ${fresh} not added yet. Your originals are never changed.` : 'No videos in the folder yet.'
    paintLibrary()
  } catch (err) {
    $('plibinfo').textContent = err.message
  }
}

$('padd').addEventListener('click', () => {
  setSelecting(false)
  $('padd-panel').hidden = false
  $('plibsearch').value = ''
  loadLibrary()
})
$('plibrefresh').addEventListener('click', loadLibrary)
$('plibsearch').addEventListener('input', paintLibrary)
$('plibclose').addEventListener('click', closeAdd)

$('plibadd').addEventListener('click', async () => {
  $('plibadd').disabled = true
  vSay('Adding...')
  try {
    const r = await api('/api/library/add', { ids: [...libSel], project: cur.id })
    vSay(r.failed.length ? `Added ${r.added}. Problem: ${r.failed.map((f) => `${f.name ?? 'a video'}: ${f.message}`).join('; ')}` : `Added ${plural(r.added, 'video')} to ${cur.name}.`, r.failed.length > 0)
    closeAdd()
    await Promise.all([loadClips(), loadProjects()])
  } catch (err) {
    vSay(err.message, true)
    paintLibrary()
  }
})

$('pphone').addEventListener('click', () => $('vfile').click())
$('vfile').addEventListener('change', () => {
  const files = [...$('vfile').files]
  $('vfile').value = ''
  if (!files.length || !cur) return
  closeAdd()
  uploadFiles(files, cur.id, () => Promise.all([loadClips(), loadProjects()]))
})

// ---- copy everything in this project as one text for Claude --------------------------------------------------------
$('pbrief').addEventListener('click', async () => {
  const goal = $('pgoal').value.trim()
  try {
    localStorage.setItem(`vibe-goal-${cur.id}`, goal)
  } catch {
    // the goal is just remembered for next time
  }
  $('pbrief').disabled = true
  try {
    const r = await api('/api/projects/brief', { project: cur.id, goal })
    const ok = await copyText(r.text)
    $('pbriefinfo').textContent = r.included === 0 ? 'None of these videos are analyzed yet, so the text only lists their names. Select them and tap Analyze first.' : `${plural(r.included, 'analyzed video')}${r.missing ? `, ${r.missing} not analyzed yet` : ''}. About ${r.tokens.toLocaleString()} tokens.`
    if (ok) vSay(`Copied everything (${plural(r.included + r.missing, 'video')}). Paste it into your Claude chat.`)
    else {
      showReport(r.text) // the page could not copy by itself: it is shown below with the Copy report button
      vSay('Tap Copy report below to copy it.', true)
    }
  } catch (err) {
    vSay(err.message, true)
  }
  $('pbrief').disabled = false
})

// ---- make the video from a plan: voice-over + cuts, on the laptop ---------------------------------------------------
let voicesLoaded = false
async function loadVoices() {
  if (voicesLoaded) return
  try {
    const { voices } = await api('/api/voices')
    const sel = $('planvoice')
    sel.replaceChildren()
    for (const v of voices) {
      if (v.id === 'original') continue // "my own voice" is chosen with the Voice dropdown above, not here
      const o = document.createElement('option')
      o.value = v.id
      o.textContent = v.id === 'original' ? v.label : `${v.id.replace(/^[a-z]+_/, '').replace(/^./, (c) => c.toUpperCase())}: ${v.label}`
      sel.append(o)
    }
    try {
      sel.value = localStorage.getItem('vibe-voice') || 'am_michael'
    } catch {
      sel.value = 'am_michael'
    }
    voicesLoaded = true
  } catch {
    // the default voice is used
  }
}
$('plantext').addEventListener('focus', loadVoices)

// ---- screenshots for the side of a landscape video ---------------------------------------------------------------------
async function loadShots() {
  if (!cur) return
  let list = []
  try {
    list = (await api('/api/shots/list', { project: cur.id })).shots
  } catch {
    // the list stays empty
  }
  const box = $('shotlist')
  box.replaceChildren()
  $('shotcount').textContent = list.length ? `${list.length} picture${list.length === 1 ? '' : 's'}` : ''
  for (const s of list) {
    const card = document.createElement('div')
    card.className = 'shotcard'
    const img = document.createElement('img')
    img.alt = `Shot ${s.number}: ${s.name}`
    img.loading = 'lazy'
    img.src = `/shot/${s.id}?k=${encodeURIComponent(key)}`
    img.addEventListener('click', () => openPicker(s))
    const info = document.createElement('div')
    info.className = 'shotname'
    const num = document.createElement('b')
    num.textContent = `Shot ${s.number}`
    const nm = document.createElement('span')
    nm.textContent = s.name || '(no name)'
    info.append(num, nm)
    const row = document.createElement('div')
    row.className = 'row'
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'small'
    copy.textContent = 'Copy'
    copy.addEventListener('click', async () => {
      copy.textContent = (await copyText(`Shot ${s.number}`)) ? 'Copied' : 'Hold to copy'
      setTimeout(() => (copy.textContent = 'Copy'), 1500)
    })
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'small danger'
    del.textContent = '\u2715'
    del.setAttribute('aria-label', `Delete shot ${s.number}`)
    del.addEventListener('click', async () => {
      if (!confirm(`Delete Shot ${s.number}? Later shots get new numbers.`)) return
      await api('/api/shots/delete', { id: s.id }).catch(() => {})
      loadShots()
    })
    row.append(copy, del)
    card.append(img, info, row)
    box.append(card)
  }
}

// tap animations: tap on the picture where a finger should tap in the video; copy the text it makes into the plan
function openPicker(s) {
  const box = $('shotpick')
  box.hidden = false
  box.replaceChildren()
  const points = []
  const title = document.createElement('h3')
  title.textContent = `Shot ${s.number}: tap where the finger should tap (up to 6, in the order they happen)`
  const wrap = document.createElement('div')
  wrap.className = 'pick'
  const img = document.createElement('img')
  img.alt = `Shot ${s.number}`
  img.src = `/shot/${s.id}?k=${encodeURIComponent(key)}`
  wrap.append(img)
  const out = document.createElement('pre')
  const paint = () => {
    wrap.querySelectorAll('.dot').forEach((d) => d.remove())
    points.forEach((p, i) => {
      const d = document.createElement('span')
      d.className = 'dot'
      d.textContent = String(i + 1)
      d.style.left = `${p.x}%`
      d.style.top = `${p.y}%`
      wrap.append(d)
    })
    out.textContent = `Shot ${s.number}${points.map((p) => ` tap ${p.x},${p.y}`).join('')}`
  }
  img.addEventListener('click', (e) => {
    if (points.length >= 6) return
    const r = img.getBoundingClientRect()
    points.push({ x: Math.round(((e.clientX - r.left) / r.width) * 100), y: Math.round(((e.clientY - r.top) / r.height) * 100) })
    paint()
  })
  const row = document.createElement('div')
  row.className = 'row'
  const mk = (text, cls, fn) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = cls
    b.textContent = text
    b.addEventListener('click', fn)
    row.append(b)
  }
  mk('Undo', 'small', () => {
    points.pop()
    paint()
  })
  mk('Clear', 'small', () => {
    points.length = 0
    paint()
  })
  mk('Copy', 'small primary', async () => {
    await copyText(out.textContent)
  })
  mk('Close', 'small', () => {
    box.hidden = true
    box.replaceChildren()
  })
  const help = document.createElement('p')
  help.className = 'hint small-hint'
  help.textContent = 'Copy it, then paste it in the plan in place of the "Shot" part: for example "Video 3 1:43-1:58 + Shot 1 tap 50,30 tap 40,75". Each tap fires as a new sentence starts, so it follows what you say.'
  box.append(title, wrap, out, row, help)
  paint()
}
$('shotadd').addEventListener('click', () => $('shotfile').click())
$('shotfile').addEventListener('change', async () => {
  const files = [...$('shotfile').files]
  $('shotfile').value = ''
  let added = 0
  for (const f of files) {
    $('shotinfo').className = 'hint small-hint'
    $('shotinfo').textContent = `Adding ${f.name}...`
    try {
      const isZip = /\.zip$/i.test(f.name)
      const res = await fetch(`/upload/shot?project=${encodeURIComponent(cur.id)}&name=${encodeURIComponent(f.name)}${isZip ? '&zip=1' : ''}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream' }, body: f })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`)
      added += data.added ?? 1
    } catch (err) {
      $('shotinfo').className = 'hint small-hint bad'
      $('shotinfo').textContent = err.message === 'Failed to fetch' ? 'The laptop did not answer. Check that it is on and try again.' : `${f.name}: ${err.message}`
      return
    }
  }
  $('shotinfo').textContent = added === 1 ? 'Screenshot added.' : `${added} screenshots added.`
  loadShots()
})

// ---- the lines of the plan: copy or delete one, or the whole plan ------------------------------------------------------
const OPTION_LINE = /^(?:[-*]\s*)?(voice|speed|sound|original sound|reframe|shape|captions|badges|step numbers|title)\s*[:=]/i
function planLineKind(t) {
  if (!t.trim()) return ''
  if (OPTION_LINE.test(t.trim()) && !t.includes('|')) return 'setting'
  if (!t.includes('|') || /^\s*\|?[\s:|-]+\|?\s*$/.test(t)) return '' // prose, or the --- line under the table header
  return /\d\s*(?:-|\u2013|to)\s*\d/.test(t) ? 'part' : ''
}
function renderPlanLines() {
  const box = $('planlines')
  box.replaceChildren()
  const lines = $('plantext').value.split('\n')
  let parts = 0
  lines.forEach((text, i) => {
    const kind = planLineKind(text)
    if (!kind) return
    if (kind === 'part') parts++
    const row = document.createElement('div')
    row.className = 'rep-row planline'
    const info = document.createElement('div')
    info.className = 'file-info'
    info.textContent = text.replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ').trim().slice(0, 140)
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'small'
    copy.textContent = 'Copy'
    copy.addEventListener('click', async () => {
      copy.textContent = (await copyText(text)) ? 'Copied' : 'Press and hold to copy'
      setTimeout(() => (copy.textContent = 'Copy'), 1500)
    })
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'small danger'
    del.textContent = '\u2715'
    del.setAttribute('aria-label', 'Delete this line')
    del.addEventListener('click', () => {
      const all = $('plantext').value.split('\n')
      all.splice(i, 1)
      $('plantext').value = all.join('\n')
      savePlan()
      renderPlanLines()
    })
    row.append(info, copy, del)
    box.append(row)
  })
  $('planinfo').className = 'hint small-hint'
  $('planinfo').textContent = parts ? `${plural(parts, 'part')} in this plan.` : PLAN_HELP
}
const PLAN_HELP = $('planinfo').textContent
function savePlan() {
  try {
    localStorage.setItem(`vibe-plan-${cur.id}`, $('plantext').value)
  } catch {
    // remembered only for this visit
  }
}
$('plantext').addEventListener('input', () => {
  savePlan()
  renderPlanLines()
})
$('planpaste').addEventListener('click', async () => {
  try {
    $('plantext').value = await navigator.clipboard.readText()
    savePlan()
    renderPlanLines()
  } catch {
    $('planinfo').textContent = 'Your browser did not allow pasting with a button. Press and hold in the box below and choose Paste.'
    $('planinfo').className = 'hint small-hint bad'
  }
})
$('plancopy').addEventListener('click', async () => {
  const ok = $('plantext').value ? await copyText($('plantext').value) : false
  $('plancopy').textContent = ok ? 'Copied' : 'Nothing to copy'
  setTimeout(() => ($('plancopy').textContent = 'Copy all'), 1500)
})
$('planclear').addEventListener('click', () => {
  if (!$('plantext').value.trim() || !confirm('Delete the whole plan text?')) return
  $('plantext').value = ''
  savePlan()
  renderPlanLines()
})
function showVoiceOptions() {
  $('aiopts').hidden = $('planmode').value === 'own' // AI voice, speed and background sound only matter when a new voice is made
  try {
    localStorage.setItem('vibe-voicemode', $('planmode').value)
  } catch {
    // remembered only for this visit
  }
}
$('planmode').addEventListener('change', showVoiceOptions)
try {
  $('planmode').value = localStorage.getItem('vibe-voicemode') === 'own' ? 'own' : 'ai'
} catch {
  // the AI voice is the default
}
showVoiceOptions()
$('planvoice').addEventListener('change', () => {
  try {
    localStorage.setItem('vibe-voice', $('planvoice').value)
  } catch {
    // remembered only for this visit
  }
})

$('planmake').dataset.busy = '1'
$('planmake').addEventListener('click', async () => {
  const text = $('plantext').value
  try {
    localStorage.setItem(`vibe-plan-${cur.id}`, text)
  } catch {
    // the plan is just remembered for next time
  }
  $('vresult').hidden = true
  $('planinfo').textContent = ''
  vSay('Checking the plan...')
  try {
    const r = await api('/api/plan/render', { project: cur.id, text, voice: $('planmode').value === 'own' ? 'original' : $('planvoice').value || undefined, sound: $('plansound').value, shape: $('planshape').value, speed: Number($('planspeed').value), reframe: $('planframe').value, captions: $('plancaps').value, zoom: $('planzoom').value, music: $('planmusic').value, title: $('plantitle').value.trim() || undefined })
    vSay(`Making the video from ${plural(r.parts, 'part')}...`)
    $('vbar').value = 0
    $('vstep').textContent = 'Starting'
    const j = await follow(r.id)
    reportJob(j)
    if (j && j.status === 'done') {
      showTab('graphics')
      loadExports()
    }
  } catch (err) {
    vSay(err.message, true)
    $('planinfo').textContent = err.details && err.details.length > 1 ? err.details.join('\n') : ''
    $('planinfo').className = 'hint small-hint bad'
  }
})

// ---- rename / delete the project, back ----------------------------------------------------------------------------
$('pback').addEventListener('click', async () => {
  setSelecting(false)
  closeAdd()
  showView('home')
  await loadProjects()
})
$('prename').addEventListener('click', async () => {
  const name = prompt('New name for this project:', cur.name)
  if (name === null || !name.trim()) return
  try {
    const r = await api('/api/projects/rename', { id: cur.id, name })
    cur = { ...cur, name: r.project.name }
    $('ptitle').textContent = `${cur.name} · ${FORMAT_TEXT[cur.format] ?? ''}`
    loadProjects()
  } catch (err) {
    vSay(err.message, true)
  }
})
$('pdelproj').addEventListener('click', async () => {
  if (!confirm(`Delete the project "${cur.name}"? Its ${plural(clips.length, 'video')} are kept as Unsorted.`)) return
  try {
    await api('/api/projects/delete', { id: cur.id })
    vSay(`Project deleted. Its videos are under Unsorted.`)
    showView('home')
    await loadProjects()
  } catch (err) {
    vSay(err.message, true)
  }
})

afterJob.push(() => cur && !$('p-project').hidden && updateBar())
afterJob.push(() => cur && !$('p-project').hidden && loadProjectExports())
tabsOpened.add('projects')
if (key) loadProjects()

// ---- the jump bar at the top of a project: Videos, Screenshots, Make the video, Results ----------------------------------
document.querySelectorAll('[data-jump]').forEach((b) =>
  b.addEventListener('click', () => {
    const id = b.dataset.jump
    const el = $(id)
    if (!el || el.hidden) return
    el.querySelector('details')?.setAttribute('open', '')
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }),
)

// ---- the exports of this project -----------------------------------------------------------------------------------------
async function loadProjectExports() {
  if (!cur) return
  try {
    paintExports((await api('/api/exports/list', { project: cur.id })).files, $('pexlist'), loadProjectExports)
  } catch {
    // the list is a convenience
  }
}
