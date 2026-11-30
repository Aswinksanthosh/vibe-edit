'use strict'
// Uploading videos from this phone in 8 MB pieces; resumes after a dropped connection. Shares app.js names.
let uploading = Promise.resolve()

async function uploadOne(file, project) {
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
    const st = await api('/api/upload/start', { name: file.name, size: file.size, project })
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
      note.textContent = `${mb(offset)} of ${mb(file.size)} · ${(speed / 1048576).toFixed(1)} MB/s`
    }
    vSay(`${file.name} is on the laptop.`)
  } catch (err) {
    if (cancelled && id) await api('/api/upload/delete', { id }).catch(() => {})
    vSay(cancelled ? 'Upload cancelled.' : `${file.name}: ${err.message}`, !cancelled)
  }
  row.remove()
}

/** Uploads one after another into `project` ('' = Unsorted); calls onDone() after each. */
function uploadFiles(list, project, onDone) {
  for (const f of list) uploading = uploading.then(() => uploadOne(f, project)).then(() => onDone?.())
}
