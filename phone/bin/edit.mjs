#!/usr/bin/env node
// Starts the Vibe Edit phone page. Exit 0 = another copy already runs (stop).
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { listAddresses, phoneUrl } from '../src/net.mjs'
import { createSync } from '../src/sync.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAuth } from '../src/auth.mjs'
import { loadConfig, saveConfig } from '../src/config.mjs'
import { appendLog } from '../src/fsutil.mjs'
import { dataPaths } from '../src/paths.mjs'
import { createApp } from '../src/server.mjs'
import { createExports } from '../src/exports.mjs'
import { createLibrary, defaultBase } from '../src/library.mjs'
import { createProjects } from '../src/projects.mjs'
import { createQueue } from '../src/queue.mjs'
import { createUploads } from '../src/uploads.mjs'
import { createShots } from '../src/shots.mjs'
import { DEFAULT_HOSTS, createVibe } from '../src/vibe.mjs'

const paths = dataPaths()
if (!existsSync(paths.config)) saveConfig(paths.config, {})
const config = loadConfig(paths.config)
const log = (line) => appendLog(paths.log, `${new Date().toISOString()} ${line}`)
const projectDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..') // the vibe-edit folder (vibe.py lives here)
const python = process.platform === 'win32' ? join(projectDir, '.venv', 'Scripts', 'python.exe') : 'python3'
const vibe = createVibe({ dir: projectDir, command: [python, join(projectDir, 'vibe.py')], graphics: [process.execPath, join(projectDir, 'graphics', 'test.mjs')], hosts: config.videoHosts.length ? config.videoHosts : DEFAULT_HOSTS })
const uploadDir = config.uploadDir || join(projectDir, 'raw')
const uploads = createUploads({ dir: uploadDir, maxBytes: config.maxUploadMB * 1024 * 1024 })
const projects = createProjects({ file: join(uploadDir, 'projects.json') })
const library = createLibrary({ base: config.projectsFolder || defaultBase(), extra: config.videoFolders })
for (const pr of projects.list()) library.ensure(pr.folder) // every project has its folder ready
uploads.cleanup()
const queue = createQueue({ vibe, uploads, statePath: join(uploadDir, 'queue.json'), log })
const exports = createExports({ dir: join(projectDir, 'exports') })
const shots = createShots({ dir: join(uploadDir, 'shots') })
const auth = createAuth({ file: paths.phones })
// Sync from another laptop (your own, over Tailscale; see src/sync.mjs): what is shared lives in these folders on this laptop.
const sync = createSync({
  roots: { raw: uploadDir, out: vibe.outDir(), exports: join(projectDir, 'exports'), projects: library.base },
  projectsFile: join(uploadDir, 'projects.json'),
  peersFile: join(paths.dir, 'peers.json'),
  onProjects: () => { for (const pr of projects.list()) library.ensure(pr.folder) },
  log,
})
// The link another laptop pastes to copy from this one: a NEW pairing key (the laptop is just one more paired device).
const invite = (label) => {
  const addresses = listAddresses(networkInterfaces())
  if (!phoneUrl(addresses, config.port, 'x', config.allow)) throw new Error('No Tailscale address found. Open the Tailscale app, sign in, and try again.')
  return phoneUrl(addresses, config.port, auth.add(label).key, config.allow)
}
const server = createApp({ config, auth, vibe, sync, invite, shots, uploads, exports, projects, library, queue, uploadsDir: uploadDir, log })
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') process.exit(0)
  log(`server error: ${err.message}\n`)
  process.exit(1)
})
server.listen(config.port, '0.0.0.0', () => {
  log(`ready on port ${config.port}\n`)
  queue.resume() // videos that were waiting when this program last stopped carry on
})
