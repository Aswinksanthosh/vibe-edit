'use strict'
// The progress page: asks the laptop which video is being made, every 2 seconds, and never gives up (a lost connection is only a note).
const key = new URLSearchParams(location.search).get('k') || ''
const $ = (id) => document.getElementById(id)
$('pback').href = `/?k=${encodeURIComponent(key)}`
let current = ''

async function ask(path, body = {}) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`Error ${res.status}`)
  return res.json()
}

async function tick() {
  try {
    const { job } = await ask('/api/job/current')
    $('pnote').textContent = ''
    if (!job) {
      $('ptitle2').textContent = 'Nothing is being made right now.'
      $('pstop2').hidden = true
      $('pbar2').value = 0
      $('pstep2').textContent = ''
    } else {
      current = job.id
      const running = job.status === 'running'
      $('ptitle2').textContent = running ? 'Making the video...' : job.status === 'done' ? 'Done. Your video is in the project\'s Exports.' : `Stopped: ${job.error || job.status}`
      $('pbar2').value = running ? job.percent : job.status === 'done' ? 100 : job.percent
      $('pstep2').textContent = `${job.progress}${job.percent ? ` · ${job.percent}%` : ''} · ${job.seconds}s`
      $('pstop2').hidden = !running
    }
  } catch {
    $('pnote').textContent = 'The laptop did not answer. Trying again... (the video keeps being made)'
  }
  setTimeout(tick, 2000)
}

$('pstop2').addEventListener('click', async () => {
  $('pstop2').disabled = true
  try {
    await ask('/api/stop', { id: current })
  } catch {
    // the next tick shows what happened
  }
  $('pstop2').disabled = false
})
tick()
