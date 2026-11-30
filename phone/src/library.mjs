/**
 * The videos already on the laptop (for example ones sent from the phone with Quick Share), so a project can pick them
 * without uploading again. Only a few named folders are looked at, only video files, only real files (no shortcuts),
 * and a phone refers to a file by an id the laptop made up; it can never name a path.
 */

import { createHash } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { EXTS } from './uploads.mjs'

export const defaultFolders = (home = homedir()) => ['Downloads', 'Videos', 'Desktop', 'Pictures'].map((f) => join(home, f))
const SKIP = new Set(['node_modules', 'appdata', '$recycle.bin', 'system volume information'])
const idOf = (path) => createHash('sha1').update(path).digest('hex').slice(0, 12)

export function createLibrary({ folders = defaultFolders(), maxDepth = 2, maxFiles = 400 } = {}) {
  function scan() {
    const found = []
    const walk = (dir, root, depth) => {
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
          if (depth < maxDepth && !SKIP.has(e.name.toLowerCase())) walk(full, root, depth + 1)
        } else if (e.isFile() && EXTS.includes(e.name.slice(e.name.lastIndexOf('.')).toLowerCase())) {
          try {
            const st = statSync(full)
            if (st.size > 0) found.push({ id: idOf(full), name: e.name, folder: basename(root), size: st.size, at: st.mtimeMs, path: full })
          } catch {
            // vanished while scanning
          }
        }
      }
    }
    for (const root of folders) walk(root, root, 0)
    return found.sort((a, b) => b.at - a.at).slice(0, maxFiles)
  }

  /** What the phone sees: no paths. */
  const list = () => scan().map(({ path, ...rest }) => rest)
  /** The path for an id, only if the file is in the current listing. */
  const pathOf = (id) => scan().find((f) => f.id === String(id)) ?? null
  return { list, pathOf, folders: () => folders.map((f) => basename(f)) }
}
