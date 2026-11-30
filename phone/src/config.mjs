import { readJson, writeAtomic } from './fsutil.mjs'

const NETWORKS = ['loopback', 'tailscale', 'lan']

export const defaults = () => ({
  port: 8802,
  allow: ['loopback', 'tailscale'], // add 'lan' to also allow your home Wi-Fi
  uploadDir: '', // where uploaded videos are kept; empty = the `raw` folder inside vibe-edit (never pushed to GitHub)
  projectsFolder: '', // where each project gets its own folder for your videos; empty = Documents\\VibeEdit\\Projects
  videoFolders: [], // optional EXTRA folders whose videos are also offered in every project (empty by default)
  maxUploadMB: 4096, // the biggest video the phone may upload
  videoHosts: [], // sites a phone may send links from; empty = the built-in list (Instagram, YouTube, TikTok ...)
})

/** Settings with safe values: anything missing or odd falls back to the default. */
export function normalizeConfig(raw) {
  const d = defaults()
  const c = raw && typeof raw === 'object' ? raw : {}
  const port = Number(c.port)
  const allow = Array.isArray(c.allow) ? c.allow.filter((n) => NETWORKS.includes(n)) : d.allow
  return {
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : d.port,
    allow: allow.length ? allow : d.allow,
    uploadDir: typeof c.uploadDir === 'string' ? c.uploadDir.trim() : '',
    projectsFolder: typeof c.projectsFolder === 'string' ? c.projectsFolder.trim() : '',
    videoFolders: Array.isArray(c.videoFolders) ? c.videoFolders.filter((f) => typeof f === 'string' && f.trim()).map((f) => f.trim()).slice(0, 10) : [],
    maxUploadMB: Number.isInteger(c.maxUploadMB) && c.maxUploadMB >= 1 && c.maxUploadMB <= 102400 ? c.maxUploadMB : d.maxUploadMB,
    videoHosts: Array.isArray(c.videoHosts) ? c.videoHosts.filter((h) => typeof h === 'string' && /^[a-z0-9.-]+$/i.test(h)) : [],
  }
}

export const loadConfig = (file) => normalizeConfig(readJson(file, {}))
export const saveConfig = (file, config) => writeAtomic(file, `${JSON.stringify(normalizeConfig(config), null, 2)}\n`)
