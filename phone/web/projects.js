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
  $('pfoot').hidden = Boolean(p.unsorted)
  showView('project')
  await loadClips()
}

async function loadClips() {
  try {
    clips = (await api('/api/upload/list', { project: cur.id })).files
    paintClips()
  } catch (err) {
    vSay(err.message, true)
  }
}

function paintClips() {
  const box = $('pclips')
  box.replaceChildren()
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
    small.textContent = c.status === 'done' ? `${mb(c.size)} · ${c.source === 'laptop' ? 'from the laptop' : 'from the phone'} · ${when(c.at)}` : `Unfinished upload: ${Math.round((100 * c.received) / c.size)}%. Choose the same file again to continue.`
    text.append(name, small)
    row.append(text)
    row.addEventListener('click', () => {
      if (!selecting) return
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
  $('panalyze').disabled = done === 0 || Boolean(currentJob)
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

// Analysing is only ever started here, on the videos you selected, one after another.
$('panalyze').dataset.busy = '1'
$('panalyze').addEventListener('click', async () => {
  const ids = clips.filter((c) => selected.has(c.id) && c.status === 'done').map((c) => c.id)
  if (!ids.length) return vSay('Select finished videos to analyze.', true)
  stopQueue = false
  $('vresult').hidden = true
  let ok = 0
  let failed = 0
  let last = ''
  for (let i = 0; i < ids.length && !stopQueue; i++) {
    const c = clips.find((x) => x.id === ids[i])
    vSay(`Analyzing ${i + 1} of ${ids.length}: ${c.name}`)
    try {
      const r = await api('/api/analyze-file', { id: c.id, lang: $('alang').value })
      $('vbar').value = 0
      $('vstep').textContent = 'Starting'
      const j = await follow(r.id)
      if (j && j.status === 'done') {
        ok++
        last = j.report
      } else if (j && j.status === 'stopped') break
      else failed++
    } catch (err) {
      vSay(err.message, true)
      failed++
      break
    }
  }
  vSay(`Analyzed ${ok} of ${ids.length}${failed ? `, ${failed} failed` : ''}. The reports are under Links, Earlier reports.`, failed > 0)
  if (last) showReport(last)
  setSelecting(false)
})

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
tabsOpened.add('projects')
if (key) loadProjects()
