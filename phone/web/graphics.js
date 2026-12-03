'use strict'
// The Graphics tab: the motion graphics test and the files the laptop made (play, download, delete).
async function loadExports() {
  try {
    paintExports((await api('/api/exports/list', { scope: 'graphics' })).files, $('vexports'), loadExports)
  } catch {
    // the list is a convenience
  }
}

function paintExports(files, box, reload) {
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
    small.textContent = `${mb(f.size)} · ${when(f.at)}`
    info.append(name, small)
    const row = document.createElement('div')
    row.className = 'row'
    const play = document.createElement('button')
    play.type = 'button'
    play.textContent = 'Play'
    let video = null
    const isAudio = /\.(wav|mp3)$/i.test(f.name)
    play.addEventListener('click', () => {
      if (video) {
        video.pause()
        video.remove()
        video = null
        play.textContent = 'Play'
        return
      }
      video = document.createElement(isAudio ? 'audio' : 'video')
      video.className = isAudio ? 'player-audio' : 'player'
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
    del.textContent = '✕'
    del.setAttribute('aria-label', `Delete ${f.name}`)
    del.addEventListener('click', async () => {
      if (!confirm(`Delete this file from the laptop?\n${f.name}`)) return
      try {
        await api('/api/exports/delete', { name: f.name })
        reload()
      } catch (err) {
        vSay(err.message, true)
      }
    })
    row.append(play, dl, del)
    card.append(info, row)
    box.append(card)
  }
}

$('vtest').dataset.busy = '1'
$('vtest').addEventListener('click', async () => {
  $('vresult').hidden = true
  vSay('Sending to the laptop...')
  try {
    const r = await api('/api/voice-test', {})
    $('vbar').value = 0
    $('vstep').textContent = 'Starting'
    reportJob(await follow(r.id))
    loadExports()
  } catch (err) {
    vSay(err.message, true)
  }
})

$('gtest').dataset.busy = '1'
$('gtest').addEventListener('click', async () => {
  $('vresult').hidden = true
  vSay('Sending to the laptop...')
  try {
    const r = await api('/api/graphics-test')
    $('vbar').value = 0
    $('vstep').textContent = 'Starting'
    reportJob(await follow(r.id))
  } catch (err) {
    vSay(err.message, true)
  }
})
afterJob.push(() => {
  if (tabsOpened.has('graphics')) loadExports()
})
registerTab('graphics', loadExports)
