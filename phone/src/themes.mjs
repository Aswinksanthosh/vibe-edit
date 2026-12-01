// Copied from the owner's vibe-hub repo (same laptop colours in both programs). Keep the two files in step.
/** Colour themes, one per laptop, so the home-screen shortcuts of 3-4 laptops are easy to tell apart. */
export const THEMES = [
  { id: 'neon', label: 'Neon pink', accent: '#ff2bd6', bg: '#0c0716', card: '#1a1030', line: '#33204f' },
  { id: 'tactical', label: 'Tactical olive', accent: '#9bb35b', bg: '#0c100a', card: '#161d12', line: '#2a3822' },
  { id: 'ocean', label: 'Ocean blue', accent: '#38bdf8', bg: '#07121c', card: '#0f2133', line: '#1c3a55' },
  { id: 'sunset', label: 'Sunset orange', accent: '#ff8a3d', bg: '#140d08', card: '#22160d', line: '#3d2a1a' },
  { id: 'violet', label: 'Violet', accent: '#a78bfa', bg: '#0e0b1a', card: '#19142e', line: '#2f2753' },
  { id: 'mint', label: 'Mint green', accent: '#34d399', bg: '#07140f', card: '#0f2519', line: '#1b4130' },
  { id: 'crimson', label: 'Crimson red', accent: '#f43f5e', bg: '#150a0d', card: '#26121a', line: '#47212b' },
  { id: 'gold', label: 'Gold', accent: '#facc15', bg: '#141006', card: '#231d0a', line: '#443a14' },
]

const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)

/** The chosen theme, or (for "auto") one picked from the laptop's own name, so no two laptops look alike by accident. */
export function resolveTheme(id, laptopName) {
  return THEMES.find((t) => t.id === id) ?? THEMES[hash(laptopName) % THEMES.length]
}

/** CSS that overrides the page's colour variables. */
export const themeCss = (t) => `:root { --accent:${t.accent}; --bg:${t.bg}; --card:${t.card}; --line:${t.line}; }\nbutton.primary { color:#0b0b0b; }\n`
