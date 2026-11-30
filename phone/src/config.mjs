import { readJson, writeAtomic } from './fsutil.mjs'

const NETWORKS = ['loopback', 'tailscale', 'lan']

export const defaults = () => ({
  port: 8802,
  allow: ['loopback', 'tailscale'], // add 'lan' to also allow your home Wi-Fi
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
    videoHosts: Array.isArray(c.videoHosts) ? c.videoHosts.filter((h) => typeof h === 'string' && /^[a-z0-9.-]+$/i.test(h)) : [],
  }
}

export const loadConfig = (file) => normalizeConfig(readJson(file, {}))
export const saveConfig = (file, config) => writeAtomic(file, `${JSON.stringify(normalizeConfig(config), null, 2)}\n`)
