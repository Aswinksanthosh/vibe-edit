/**
 * "Copy everything for Claude": the saved reports of a project's videos as ONE text to paste into a chat.
 * It is built only from reports that already exist on the laptop (it never analyses anything). Local file paths and
 * the like are removed, so the text is just about the content. Roughly 4 characters = 1 token.
 */

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { statSync } from 'node:fs'

const MAX_CHARS = 80_000
const DROP = /^(Files|Frames):/ // lines that name folders on this laptop
// A "Source:" line is dropped only when it names a file on this laptop (a video link there is useful and fine to share).
const LOCAL_SOURCE = /^Source:(?:\s*\|?\s*$|.*\|\s*(?:[A-Za-z]:[\\/]|\/))/

/**
 * The id of the report vibe.py makes for a file: sha1 of "<resolved path><size><mtime in nanoseconds>", first 8 hex characters.
 * (This mirrors cmd_analyze in vibe.py; a test runs the real analyzer and checks that the two agree.)
 */
export function reportKey(path) {
  const st = statSync(path, { bigint: true })
  return createHash('sha1').update(`${resolve(path)}${st.size}${st.mtimeNs}`).digest('hex').slice(0, 8)
}

/** The "Files: <folder>" line of a report names its folder; the last part is the report id. */
export function reportIdFromText(text) {
  return /^Files: .*[\\/]([0-9a-f]{8})\s*$/m.exec(String(text))?.[1] ?? ''
}

export const cleanReport = (text) => String(text).split(/\r?\n/).filter((l) => !DROP.test(l) && !LOCAL_SOURCE.test(l)).join('\n').trim()

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** videos: [{ name, text|null }]. Returns { text, included, missing, tokens }. */
export function buildBrief({ projectName, formatText = '', videos, goal = '' }) {
  const list = [...videos].sort((a, b) => natural.compare(a.name, b.name))
  const included = list.filter((v) => v.text).length
  const head = [
    `# Video project: ${projectName}${formatText ? ` (${formatText})` : ''}`,
    `${list.length} video${list.length === 1 ? '' : 's'}, ${included} analysed.`,
    `Goal: ${String(goal).replace(/\s+/g, ' ').trim().slice(0, 300) || '(not said yet: ask me what the video is about)'}`,
    '',
    'Each video below has its length, pace (cuts per minute), silence and a timestamped transcript. Please suggest, briefly:',
    '1. the best structure/template for this video,',
    '2. which parts of which video to use, with timestamps, in order,',
    '3. a clearer rewritten English script for the voice-over, one line per part.',
    '',
  ]
  const parts = list.map((v, i) => `## Video ${i + 1}: ${v.name}\n${v.text ? cleanReport(v.text) : '(not analysed yet)'}\n`)
  let text = `${head.join('\n')}\n${parts.join('\n')}`
  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS)}\n\n(cut here: the project text is very long. Copy fewer videos at a time.)`
  return { text, included, missing: list.length - included, tokens: Math.ceil(text.length / 4) }
}
