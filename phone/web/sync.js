'use strict'
// Sync from another laptop (see src/sync.mjs). Shares `api`, `$`, `mb`, `copyText` (app.js).
let syncTimer = 0

function syncSay(text, bad = false) {
  $('syncstatus').textContent = text
  $('syncstatus').className = bad ? 'hint small-hint bad' : 'hint small-hint'
}

function paintSyncStatus(s) {
  const running = Boolean(s.running)
  $('syncbar').hidden = !running
  $('syncstop').hidden = !running
  document.querySelectorAll('#syncpeers .sync-go').forEach((b) => (b.disabled = running))
  if (running) {
    $('syncbar').value = s.bytesTotal ? Math.min(100, (100 * s.bytesDone) / s.bytesTotal) : s.phase === 'listing' ? 0 : 100
    syncSay(s.phase === 'copying' ? `Copying ${s.done} of ${s.total} (${mb(s.bytesDone)} of ${mb(s.bytesTotal)}): ${s.current}` : 'Asking the other laptop what it has...')
    return
  }
  if (s.phase === 'idle') return
  const parts = [`${s.copied} copied`, `${s.skipped} already here`]
  if (s.kept) parts.push(`${s.kept} kept (yours is newer)`)
  if (s.projectsAdded) parts.push(`${s.projectsAdded} project${s.projectsAdded === 1 ? '' : 's'} added`)
  const head = s.phase === 'done' ? 'Done' : s.phase === 'stopped' ? 'Stopped' : s.phase === 'failed' ? `It could not finish: ${s.message}` : 'Done, with problems'
  syncSay(`${head}${s.phase === 'failed' ? '' : `: ${parts.join(', ')}.`}${s.errors?.length ? `\n${s.errors.join('\n')}` : ''}`, s.phase === 'failed' || s.phase === 'done-with-problems')
}

async function pollSync() {
  clearTimeout(syncTimer)
  try {
    const s = await api('/api/sync/status')
    paintSyncStatus(s)
    if (s.running) syncTimer = setTimeout(pollSync, 1000)
    else if (typeof loadProjects === 'function' && s.phase !== 'idle') loadProjects().catch(() => {}) // the project list may have grown
  } catch {
    syncTimer = setTimeout(pollSync, 3000)
  }
}

async function loadSyncPeers() {
  const box = $('syncpeers')
  box.replaceChildren()
  let d
  try {
    d = await api('/api/sync/peers')
  } catch (err) {
    syncSay(err.message, true)
    return
  }
  for (const p of d.peers) {
    const row = document.createElement('div')
    row.className = 'rep-row'
    const info = document.createElement('div')
    info.className = 'file-info'
    info.textContent = `${p.name} · ${p.address}`
    const go = document.createElement('button')
    go.type = 'button'
    go.className = 'primary analyze sync-go'
    go.textContent = 'Sync now'
    go.addEventListener('click', async () => {
      try {
        await api('/api/sync/start', { peer: p.id, referenceVideos: $('syncref').checked, originals: $('syncorig').checked })
        syncSay('Starting...')
        pollSync()
      } catch (err) {
        syncSay(err.message, true)
      }
    })
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'del danger'
    del.textContent = '\u2715'
    del.setAttribute('aria-label', `Remove ${p.name}`)
    del.addEventListener('click', async () => {
      if (!confirm(`Remove the laptop "${p.name}" from this list? Nothing is deleted.`)) return
      await api('/api/sync/peer-remove', { id: p.id }).catch(() => {})
      loadSyncPeers()
    })
    row.append(info, go, del)
    box.append(row)
  }
  if (!d.peers.length) {
    const none = document.createElement('p')
    none.className = 'hint small-hint'
    none.textContent = 'No other laptop yet. Add one below.'
    box.append(none)
  }
  paintSyncStatus(d.status)
  if (d.status.running) pollSync()
}

$('syncopen').addEventListener('click', () => {
  const open = $('syncbody').hidden
  $('syncbody').hidden = !open
  if (open) loadSyncPeers()
})

$('syncadd').addEventListener('click', async () => {
  try {
    await api('/api/sync/peer-add', { name: $('syncname').value, url: $('syncurl').value })
    $('syncurl').value = ''
    $('syncname').value = ''
    syncSay('Laptop added.')
    loadSyncPeers()
  } catch (err) {
    syncSay(err.message, true)
  }
})

$('syncinvite').addEventListener('click', async () => {
  try {
    const j = await api('/api/sync/invite')
    $('syncinvitebox').value = j.url
    $('syncinvitebox').hidden = false
    $('syncinvitenote').hidden = false
    $('syncinvitebox').select()
    if (await copyText(j.url)) syncSay('The link is copied. Paste it on the other laptop.')
  } catch (err) {
    syncSay(err.message, true)
  }
})

$('syncstop').addEventListener('click', async () => {
  await api('/api/sync/stop').catch(() => {})
  pollSync()
})
