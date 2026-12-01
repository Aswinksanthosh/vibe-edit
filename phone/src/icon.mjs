// Copied from the owner's vibe-hub repo (same laptop colours in both programs). Keep the two files in step.
/** A home-screen icon drawn from scratch (no image libraries): a rounded square in the laptop's colour with its first letter. */
import { deflateSync } from 'node:zlib'

const G = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.####'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], 3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

/** The letters shown for a laptop name: a short name (up to 3 letters or digits, like TUF or ROG) as it is, otherwise the initials of its words (at most 3), otherwise its first letter (V when there is none). */
export function iconText(name) {
  const clean = String(name).replace(/[^A-Za-z0-9 ]/g, ' ').trim()
  const squashed = clean.replace(/\s+/g, '')
  if (!squashed) return 'V'
  if (squashed.length <= 3) return squashed.toUpperCase()
  const words = clean.split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 3) : squashed[0]).toUpperCase()
}

/** A square PNG of `size` pixels: the accent colour fills a rounded square, the text (up to 3 characters) is dark on top of it. */
export function makeIcon(size, accent, bg, text) {
  const [ar, ag, ab] = rgb(accent)
  const [br, bgc, bb] = rgb(bg)
  const chars = [...String(text).slice(0, 3)].map((c) => G[c] ?? G.V)
  const n = chars.length || 1
  const cell = Math.max(1, Math.floor(Math.min((size * 0.72) / (6 * n - 1), (size * 0.56) / 7)))
  const gw = cell * (6 * n - 1)
  const gh = cell * 7
  const gx = Math.floor((size - gw) / 2)
  const gy = Math.floor((size - gh) / 2)
  const radius = size * 0.22
  const raw = Buffer.alloc(size * (size * 4 + 1))
  const SS = 3
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    for (let x = 0; x < size; x++) {
      let inside = 0
      let ink = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + 0.5) / SS
          const py = y + (sy + 0.5) / SS
          const dx = Math.max(radius - px, 0, px - (size - radius))
          const dy = Math.max(radius - py, 0, py - (size - radius))
          if (dx * dx + dy * dy <= radius * radius) inside++
          const lx = Math.floor((px - gx) / cell)
          const ly = Math.floor((py - gy) / cell)
          const ci = Math.floor(lx / 6)
          if (lx >= 0 && ly >= 0 && ly < 7 && ci < n && lx % 6 < 5 && chars[ci][ly][lx % 6] === '#') ink++
        }
      }
      const total = SS * SS
      const o = y * (size * 4 + 1) + 1 + x * 4
      const k = ink / total
      raw[o] = Math.round(ar * (1 - k) + br * k)
      raw[o + 1] = Math.round(ag * (1 - k) + bgc * k)
      raw[o + 2] = Math.round(ab * (1 - k) + bb * k)
      raw[o + 3] = Math.round((255 * inside) / total)
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head[8] = 8
  head[9] = 6
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
