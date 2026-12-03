/**
 * `+ Shot https://raw.githubusercontent.com/...` in a plan: the LAPTOP downloads that picture (never the phone). Only https links on
 * raw.githubusercontent.com are accepted (so a plan can never make the program call another address), no redirects, a time limit and the
 * same 12 MB cap as any screenshot; the type is checked by the first bytes when it is stored.
 */
import { MAX_SHOT } from './shots.mjs'

export const SHOT_URL = /^https:\/\/raw\.githubusercontent\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._\/~%-]+$/
export const MAX_URLS = 12

/** The links written after "Shot " in a plan text: { all: every one (also the refused ones), ok: the allowed ones }. */
export function shotLinks(text) {
  const all = [...String(text ?? '').matchAll(/\bShot\s+(https?:\/\/[^\s|+]+)/gi)].map((m) => m[1])
  return { all: [...new Set(all)], ok: [...new Set(all.filter((u) => SHOT_URL.test(u) && !u.includes('..')))] }
}

/** The picture's bytes, or an Error with a plain message. `fetchFn` is only replaced in tests. */
export async function downloadShot(url, fetchFn = fetch) {
  if (!SHOT_URL.test(url) || url.includes('..')) throw new Error('Only https://raw.githubusercontent.com/... links can be used for a Shot.')
  let res
  try {
    res = await fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'vibe-edit' } })
  } catch {
    throw new Error(`The laptop could not download ${url.split('/').pop()}. Check the link and that the laptop is online.`)
  }
  if (!res.ok) throw new Error(`The link ${url.split('/').pop()} answered ${res.status}. Is the file in the repository, and is the repository public?`)
  const len = Number(res.headers.get('content-length') ?? 0)
  if (len > MAX_SHOT) throw new Error('That picture is too big (the most is 12 MB).')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_SHOT) throw new Error('That picture is too big (the most is 12 MB).')
  return buf
}
