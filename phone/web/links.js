'use strict'
// The Links tab: analyse a video link (Instagram, YouTube, TikTok ...) and keep the earlier reports.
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
        loadReports()
      } catch (err) {
        vSay(err.message, true)
      }
    })
    row.append(open, del)
    box.append(row)
  }
}

async function loadReports() {
  try {
    const s = await api('/api/state')
    paintReports(s.reports)
    if (!s.available) vSay('vibe-edit was not found next to the other projects. Clone it into the same folder and run its Install.cmd.', true)
    else if (s.running && !currentJob) {
      reportJob(await follow(s.running.id)) // a job started earlier is still going: pick it up
    }
  } catch (err) {
    vSay(err.message, true)
  }
}
afterJob.push(() => {
  if (!$('tab-links').hidden || tabsOpened.has('links')) loadReports()
})

$('vgo').dataset.busy = '1'
$('vgo').addEventListener('click', async () => {
  const url = $('vurl').value.trim()
  if (!url) return vSay('Paste a video link first.', true)
  $('vresult').hidden = true
  vSay('Sending to the laptop...')
  try {
    const r = await api('/api/analyze', { url, lang: $('vlang').value })
    $('vbar').value = 0
    $('vstep').textContent = 'Starting'
    reportJob(await follow(r.id))
  } catch (err) {
    vSay(err.message, true)
  }
})

$('vclear').addEventListener('click', async () => {
  if (!confirm('Delete ALL earlier reports, with their downloaded videos and transcripts?')) return
  try {
    const r = await api('/api/clear')
    vSay(`Deleted ${r.removed} report${r.removed === 1 ? '' : 's'}.`)
    $('vresult').hidden = true
    loadReports()
  } catch (err) {
    vSay(err.message, true)
  }
})

registerTab('links', loadReports)
// A job may already be running (started before this page was opened): pick it up whichever tab is showing.
if (key) api('/api/state').then((s) => s.running && !currentJob && follow(s.running.id).then(reportJob), () => {})
