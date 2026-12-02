/**
 * The videos you copied (for example over USB from your phone) into a project's own folder on the laptop,
 * `Documents\VibeEdit\Projects\<project folder>`. Only that folder is looked at (plus any extra folders you list in
 * the settings), only video files, only real files (no shortcuts), one level of sub-folders. The folder name comes
 * from the project (made safe by projects.mjs), never from the phone, and the phone refers to a file by an id the
 * laptop made up, never by a path.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { EXTS } from './uploads.mjs'

export const defaultBase = (home = homedir()) => join(home, 'Documents', 'VibeEdit', 'Projects')
const idOf = (path) => createHash('sha1').update(path).digest('hex').slice(0, 12)

export function createLibrary({ base = defaultBase(), extra = [], maxDepth = 1, maxFiles = 400 } = {}) {
  const dirOf = (folder) => join(base, folder)

  function scanOne(root, label) {
    const found = []
    const walk = (dir, depth) => {
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue
        const full = join(dir, e.name)
        if (e.isDirectory()) {
          if (depth < maxDepth) walk(full, depth + 1)
        } else if (e.isFile() && EXTS.includes(e.name.slice(e.name.lastIndexOf('.')).toLowerCase())) {
          try {
            const st = statSync(full)
            if (st.size > 0) found.push({ id: idOf(full), name: e.name, folder: label, size: st.size, at: st.mtimeMs, path: full })
          } catch {
            // vanished while scanning
          }
        }
      }
    }
    walk(root, 0)
    return found
  }

  /** The videos of one project folder (and the extra folders, if any), newest first. */
  const scan = (folder) => [...scanOne(dirOf(folder), 'Project folder'), ...extra.flatMap((f) => scanOne(f, basename(f)))].sort((a, b) => b.at - a.at).slice(0, maxFiles)

  /** What the phone sees: no paths. */
  const list = (folder) => scan(folder).map(({ path, ...rest }) => rest)
  /** The file for an id, only if it is in this project's current listing. */
  const pathOf = (folder, id) => scan(folder).find((f) => f.id === String(id)) ?? null
  /** Creates the project's folder so there is somewhere to copy videos to. */
  const ensure = (folder) => {
    try {
      mkdirSync(dirOf(folder), { recursive: true })
      return true
    } catch {
      return false
    }
  }
  return { list, pathOf, ensure, base, where: dirOf, extraFolders: () => extra.map((f) => basename(f)) }
}
