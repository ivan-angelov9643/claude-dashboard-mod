// Every colour the mod draws with, in a dark set (the original look) and a light set. The light set keeps each
// colour's hue and turns its lightness: text and meters go deep (Tailwind 600-700 steps) so they read on a pale card
// and on a light terminal, surfaces go near white. `hooks/lib/palette.test.ts` checks the contrast of every pair.
//
// Nothing here decides which set is used: drawing code calls `pal()`, and whoever knows the app's appearance calls
// `setScheme()`. Until something does, it is dark, exactly as before.

export type Scheme = 'dark' | 'light'

export type Palette = {
  /** The mod's signature cyan: frame, running agents, active tab and filter. */
  accent: string
  /** Text drawn on a solid accent fill (the lit button, the active tab). */
  onAccent: string
  /** The desktop glass card behind the band and the agent cards (eight-digit hex, translucent). */
  card: string
  /** The border of the panes, the settings board and its dividers. */
  edge: string
  /** A faint rule: the dotted divider line of the settings pane. */
  rule: string
  /** The empty part of a bar, on the desktop card and as dim glyphs on the terminal. */
  track: string
  trackTerminal: string
  /** The row picked in the settings pane, and the key caps beside the hints. */
  picked: string
  keycap: string
  keycapText: string
  /** Agent states, as text. */
  running: string
  waiting: string
  stuck: string
  done: string
  failed: string
  stopped: string
  idle: string
  /** The fill of a running agent's bar: amber, so it reads apart from the cyan accent. */
  runningBar: string
  /** Context, day-cost and weekly meters by how full: below 60%, from 60%, 80% and 90%. */
  levelOk: string
  levelWarn: string
  levelHigh: string
  levelCrit: string
  /** A cold cache, and the saving a warm one makes. */
  cold: string
  saved: string
  /** Models. */
  opus: string
  sonnet: string
  haiku: string
  /** Efforts: low, high and xhigh, max (medium is the plain text colour). */
  effortLow: string
  effortHigh: string
  effortMax: string
  /** The weekly meter's slices: the first eight projects, then what no project owns, then what is left. */
  slices: readonly string[]
  other: string
  free: string
}

export const PALETTES: Record<Scheme, Palette> = {
  dark: {
    accent: '#22d3ee',
    onAccent: '#0b1220',
    card: '#0f172acc',
    edge: '#475569',
    rule: '#334155',
    track: '#334155',
    trackTerminal: '#4b5563',
    picked: '#3a3a3a',
    keycap: '#3a3a3a',
    keycapText: '#e2e8f0',
    running: '#22d3ee',
    waiting: '#facc15',
    stuck: '#fb923c',
    done: '#4ade80',
    failed: '#f85149',
    stopped: '#94a3b8',
    idle: '#64748b',
    runningBar: '#fbbf24',
    levelOk: '#4ade80',
    levelWarn: '#facc15',
    levelHigh: '#fb923c',
    levelCrit: '#f85149',
    cold: '#94a3b8',
    saved: '#4ade80',
    opus: '#e8a14a',
    sonnet: '#a78bfa',
    haiku: '#4ec37a',
    effortLow: '#7cc0ff',
    effortHigh: '#f472b6',
    effortMax: '#f85149',
    slices: ['#4f9cf9', '#f5a524', '#17c964', '#f31260', '#a78bfa', '#22d3ee', '#f472b6', '#a3e635'],
    other: '#6b7280',
    free: '#3f3f46',
  },
  light: {
    accent: '#0e7490',
    onAccent: '#ffffff',
    card: '#f8fafcf2',
    edge: '#8696ac',
    rule: '#cbd5e1',
    track: '#dbe3ed',
    trackTerminal: '#7a8aa1',
    picked: '#dbe5f1',
    keycap: '#e2e8f0',
    keycapText: '#1e293b',
    running: '#0e7490',
    waiting: '#a16207',
    stuck: '#c2410c',
    done: '#15803d',
    failed: '#dc2626',
    stopped: '#475569',
    idle: '#64748b',
    runningBar: '#c2680a',
    levelOk: '#15803d',
    levelWarn: '#a16207',
    levelHigh: '#c2410c',
    levelCrit: '#dc2626',
    cold: '#64748b',
    saved: '#15803d',
    opus: '#b45309',
    sonnet: '#6d28d9',
    haiku: '#047857',
    effortLow: '#0369a1',
    effortHigh: '#be185d',
    effortMax: '#b91c1c',
    slices: ['#2563eb', '#b45309', '#15803d', '#be123c', '#6d28d9', '#0e7490', '#be185d', '#4d7c0f'],
    other: '#6b7280',
    free: '#e5e7eb',
  },
}

let scheme: Scheme = 'dark'

/** The colours in use. Read at draw time, never kept in a module-level constant, so a change of scheme shows on the next draw. */
export const pal = (): Palette => PALETTES[scheme]

export const getScheme = (): Scheme => scheme

/** Picks the set. The caller decides when (a setting, the app's own theme); it does not redraw by itself. */
export const setScheme = (next: Scheme): void => {
  scheme = next
}
