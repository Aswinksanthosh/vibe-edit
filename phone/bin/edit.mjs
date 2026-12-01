#!/usr/bin/env node
// Starts the Vibe Edit phone page. Exit 0 = another copy already runs (stop).
import { existsSync } from 'node:fs'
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
const server = createApp({ config, auth: createAuth({ file: paths.phones }), vibe, shots, uploads, exports, projects, library, queue, uploadsDir: uploadDir, log })
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') process.exit(0)
  log(`server error: ${err.message}\n`)
  process.exit(1)
})
server.listen(config.port, '0.0.0.0', () => {
  log(`ready on port ${config.port}\n`)
  queue.resume() // videos that were waiting when this program last stopped carry on
})
