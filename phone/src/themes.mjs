// Copied from the owner's vibe-hub repo (same laptop colours in both programs). Keep the two files in step.
/**
 * The look of one laptop, so the shortcuts and pages of 3-4 laptops are easy to tell apart. A theme is a colour AND a style:
 *   neon      soft, glowing, rounded (the ROG look)        tactical  sharp, uppercase, chamfered corners (the TUF look)
 *   clean     plain and calm
 * `themeCss` writes the colour variables and the style's own rules; the page itself never knows which one is on.
 */
export const THEMES = [
  { id: 'neon', label: 'Neon pink', look: 'neon', accent: '#ff5fae', bg: '#0c0716', card: '#1a1030' },
  { id: 'tactical', label: 'Tactical olive', look: 'tactical', accent: '#9bb35b', bg: '#0c100a', card: '#161d12' },
  { id: 'ocean', label: 'Ocean blue', look: 'clean', accent: '#4fb3ff', bg: '#07121c', card: '#0f2133' },
  { id: 'sunset', label: 'Sunset orange', look: 'tactical', accent: '#ff8a3d', bg: '#140d08', card: '#22160d' },
  { id: 'violet', label: 'Violet', look: 'neon', accent: '#a78bfa', bg: '#0e0b1a', card: '#19142e' },
  { id: 'mint', label: 'Mint green', look: 'clean', accent: '#34d399', bg: '#07140f', card: '#0f2519' },
  { id: 'crimson', label: 'Crimson red', look: 'tactical', accent: '#f43f5e', bg: '#150a0d', card: '#26121a' },
  { id: 'gold', label: 'Gold', look: 'tactical', accent: '#ffa927', bg: '#141006', card: '#231d0a' },
]

const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)

/** The chosen theme, or (for "auto") one picked from the laptop's own name, so no two laptops look alike by accident. */
export function resolveTheme(id, laptopName) {
  return THEMES.find((t) => t.id === id) ?? THEMES[hash(laptopName) % THEMES.length]
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const mix = (a, b, t) => `#${rgb(a).map((v, i) => Math.round(v * t + rgb(b)[i] * (1 - t)).toString(16).padStart(2, '0')).join('')}`
const rgba = (hex, a) => `rgba(${rgb(hex).join(',')},${a})`

const SHAPE = { clean: ['18px', '14px', '14px'], neon: ['26px', '999px', '22px'], tactical: ['4px', '3px', '3px'] }

const LOOK_CSS = {
  clean: () => '',
  neon: (t) => `
h1{font-weight:300;font-style:italic}
.card,.steam{box-shadow:0 8px 30px -12px ${rgba(t.accent, 0.45)}}
.b{background:linear-gradient(135deg,${rgba(t.accent, 0.42)},${rgba(mix(t.accent, '#7a4bff', 0.5), 0.32)});border-color:${rgba(t.accent, 0.55)}}
.b.go,.b.tile.on{background:linear-gradient(135deg,${t.accent},${mix(t.accent, '#b05cff', 0.5)});color:#fff}
`,
  tactical: (t) => `
h1{font-weight:900;text-transform:uppercase;letter-spacing:.1em;color:${t.accent};border-left:6px solid var(--a);padding-left:10px}
.card,.steam{clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px)}
.b,.item,.opt,.tile,.quick button{clip-path:polygon(9px 0,100% 0,100% calc(100% - 9px),calc(100% - 9px) 100%,0 100%,0 9px)}
.b,.b.tile{text-transform:uppercase;letter-spacing:.06em;font-weight:700;font-size:.82rem}
.b.pwr{clip-path:none;border-radius:3px}
.avatar{border-radius:3px}
`,
}

const BACKGROUND = {
  clean: (t) => `body{background:radial-gradient(120% 60% at 85% -8%,${mix(t.accent, t.bg, 0.22)} 0,${t.bg} 62%);background-attachment:fixed}`,
  neon: (t) => `body{background:radial-gradient(90% 55% at 90% -5%,${mix(t.accent, t.bg, 0.45)} 0,transparent 60%),radial-gradient(80% 50% at 0% 105%,${mix('#5b3bd6', t.bg, 0.35)} 0,transparent 60%),${t.bg};background-attachment:fixed}`,
  tactical: (t) => `body{background:repeating-linear-gradient(135deg,${rgba(t.accent, 0.05)} 0 2px,transparent 2px 26px),linear-gradient(165deg,${mix(t.accent, t.bg, 0.1)} 0,${t.bg} 60%);background-attachment:fixed}`,
}

/** CSS for the page: colour variables (the hub's names and the PC controls' names) plus the style of this laptop. */
export function themeCss(t) {
  const [r, rb, rt] = SHAPE[t.look] ?? SHAPE.clean
  return `:root{--accent:${t.accent};--a:${t.accent};--a2:${mix(t.accent, t.bg, 0.22)};--bg:${t.bg};--card:${rgba(t.card, 0.8)};--line:${rgba(t.accent, 0.28)};--r:${r};--rb:${rb};--rt:${rt}}
${BACKGROUND[t.look]?.(t) ?? BACKGROUND.clean(t)}
${(LOOK_CSS[t.look] ?? LOOK_CSS.clean)(t)}`
}
