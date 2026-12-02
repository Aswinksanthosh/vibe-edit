/**
 * This laptop's name and colour theme. They are set ONCE in Vibe Hub (its Home tab) and only READ here from the hub's own
 * settings file on the same laptop (name and theme, nothing else), so every program of one laptop has the same colour.
 */
import { readFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { THEMES, resolveTheme } from './themes.mjs'

const cleanName = (s) => String(s).replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16)

export function readLaptop(file = join(homedir(), '.vibehub', 'config.json')) {
  let c = {}
  try {
    c = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // no hub settings yet: the computer's own name and an automatic colour
  }
  const name = (typeof c.name === 'string' && cleanName(c.name)) || cleanName(hostname()) || 'Laptop'
  const theme = typeof c.theme === 'string' && THEMES.some((t) => t.id === c.theme) ? c.theme : 'auto'
  const hubPort = Number.isInteger(c.port) && c.port >= 1024 && c.port <= 65535 ? c.port : 8800
  return { name, theme: resolveTheme(theme, name), hubPort }
}
