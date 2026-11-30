#!/usr/bin/env node
// Motion graphics test: renders a 3-second animated title three ways into exports/ so you can try them in CapCut.
// Needs Node.js 22.19+ and internet the FIRST time only (HyperFrames downloads a small Chrome and the animation library).
// Progress goes to stderr as "@@PROGRESS <percent> <text>" lines; the readable summary goes to stdout.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { VARIANTS, buildComposition } from './template.mjs'

export const HYPERFRAMES = 'hyperframes@0.10.2' // pinned, so a new release cannot change how this works
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const work = join(here, 'work')
const exportsDir = join(root, 'exports')
const win = process.platform === 'win32'
// Nothing is reported to anyone: usage reporting is switched off for every child program.
const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1', HYPERFRAMES_SKIP_SKILLS: '1', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' }

const progress = (pct, text) => console.error(`@@PROGRESS ${pct} ${text}`)

export function nodeOk(version = process.versions.node) {
  const [a = 0, b = 0] = version.split('.').map(Number)
  return a > 22 || (a === 22 && b >= 19)
}

/** Runs a fixed command (constants only, no user text) and returns its output; throws with the last lines if it fails. */
function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(win ? `${cmd}.cmd` : cmd, args, { cwd, env, shell: win, windowsHide: true })
    let out = ''
    const add = (d) => (out = (out + d).slice(-4000))
    p.stdout.on('data', add)
    p.stderr.on('data', add)
    p.on('error', (e) => reject(new Error(`could not run ${cmd}: ${e.message}`)))
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${args[0]} failed (code ${code}):\n${out.split(/\r?\n/).filter(Boolean).slice(-8).join('\n')}`))))
  })
}

async function main() {
  if (!nodeOk()) throw new Error(`HyperFrames needs Node.js 22.19 or newer, and this laptop has ${process.versions.node}. Run vibe-edit's Install.cmd again: it installs a newer Node.js.`)
  mkdirSync(exportsDir, { recursive: true })

  if (!existsSync(join(work, 'hyperframes.json'))) {
    progress(5, 'Setting up the graphics project (first time only)')
    await run('npx', ['--yes', HYPERFRAMES, 'init', 'work', '--example', 'blank', '--resolution', 'portrait', '--non-interactive', '--skip-skills', '--skip-transcribe'], here)
  }
  if (!existsSync(join(work, 'node_modules', 'gsap', 'dist', 'gsap.min.js'))) {
    progress(15, 'Installing the animation library (first time only)')
    await run('npm', ['install', 'gsap@3', '--no-audit', '--no-fund'], work)
  }

  const made = []
  let i = 0
  for (const v of VARIANTS) {
    const pct = 25 + Math.round((i / VARIANTS.length) * 70)
    progress(pct, `Rendering: ${v.label}`)
    writeFileSync(join(work, `title-${v.key}.html`), buildComposition({ background: v.background }))
    await run('npx', ['--yes', HYPERFRAMES, 'render', '.', '-c', `title-${v.key}.html`, '--format', v.format, '-o', `../../exports/${v.file}`], work)
    const file = join(exportsDir, v.file)
    if (!existsSync(file)) throw new Error(`${v.file} was not created.`)
    made.push({ ...v, mb: (statSync(file).size / 1048576).toFixed(1) })
    i++
  }

  progress(98, 'Done')
  console.log(`# Motion graphics test: it works

Made ${made.length} short videos (3 seconds each, 1080x1920). Find them under "Made by the laptop" below: tap Play to watch, Download to put one on your phone.

${made.map((m, n) => `${n + 1}. ${m.file} (${m.mb} MB): ${m.label}`).join('\n')}

Now try them in CapCut (this is the real test):
- Video 1 is a normal clip. Just add it after your video.
- Video 2: add it as an overlay on top of your video, tap it, choose "Chroma key" and pick the green. The green disappears and only the lion, title and orange pill stay.
- Video 3: add it as an overlay. If CapCut shows black behind the text, it does not support transparent video; then we use video 2's way.

Tell Claude which one worked.
`)
}

// Run only when started directly (so tests can import nodeOk without rendering anything).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
