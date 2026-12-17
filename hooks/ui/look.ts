import type { AgentState } from '../lib/agents'

export const ACCENT = '#22d3ee'

// Desktop is a glass card in the mono face, so a box's cells match the ones fit.ts counts;
// the terminal a plain round box in the accent colour.
export const frame = (
  surface: string,
): { borderStyle: string; borderColor: string; backgroundColor?: string; mono?: boolean } =>
  surface === 'desktop'
    ? { borderStyle: 'round', borderColor: `${ACCENT}55`, backgroundColor: '#0f172acc', mono: true }
    : { borderStyle: 'round', borderColor: ACCENT }

// The empty part of a bar, lighter than what is behind it: the desktop card, and on the terminal a dim
// foreground for the ▱ glyphs.
export const TRACK = '#334155'
export const TRACK_TERMINAL = '#4b5563'

export type BarRun = { text: string; color?: string; backgroundColor?: string; dim?: boolean }

// A bar of one cell per entry of `on`, as runs of Text. The terminal draws ▰ in `color` and ▱ in the dim
// track colour; ▰▱ are East Asian ambiguous, so a font may draw them wider than the one column counted
// here: always leave a real space after the bar. Any other surface gets spaces on a background colour.
export const barRuns = (surface: string, on: boolean[], color: string): BarRun[] => {
  const runs: { isOn: boolean; n: number }[] = []
  for (const isOn of on) {
    const last = runs[runs.length - 1]
    if (last?.isOn === isOn) last.n++
    else runs.push({ isOn, n: 1 })
  }
  if (surface === 'terminal') {
    return runs.map(({ isOn, n }) => ({ text: (isOn ? '▰' : '▱').repeat(n), color: isOn ? color : TRACK_TERMINAL }))
  }
  return runs.map(({ isOn, n }) => ({ text: ' '.repeat(n), backgroundColor: isOn ? color : TRACK }))
}

// The desktop's bar, as the mockup draws it: a thin rounded track with the fill in rounded runs on it,
// one run per stretch of filled cells. Boxes can't be thinner than a row or round, so it is a drawing.
// CELL_PX is a cell's width in the card's mono face; the Svg sits in a Box `on.length` cells wide.
export const CELL_PX = 6
const BAR_ROW = 14
const BAR_THICK = 4
export const barSvg = (on: boolean[], color: string): string => {
  const full = on.length * CELL_PX
  const y = (BAR_ROW - BAR_THICK) / 2
  const rect = (x: number, w: number, fill: string) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${BAR_THICK}" rx="${BAR_THICK / 2}" fill="${fill}"/>`
  const runs: [number, number][] = []
  on.forEach((isOn, i) => {
    if (!isOn) return
    const last = runs[runs.length - 1]
    if (last?.[1] === i) last[1] = i + 1
    else runs.push([i, i + 1])
  })
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${full}" height="${BAR_ROW}" viewBox="0 0 ${full} ${BAR_ROW}">` +
    rect(0, full, TRACK) +
    runs.map(([a, b]) => rect(a * CELL_PX, (b - a) * CELL_PX, color)).join('') +
    '</svg>'
  )
}

export const stateEmoji: Record<AgentState, string> = {
  running: '⏳',
  waiting: '✋',
  stuck: '⚠️',
  done: '✅',
  failed: '❌',
  stopped: '⏹️',
  idle: '💤',
}

export const stateColor: Record<AgentState, string> = {
  running: ACCENT,
  waiting: '#facc15',
  stuck: '#fb923c',
  done: '#4ade80',
  failed: '#f85149',
  stopped: '#94a3b8',
  idle: '#64748b',
}

// The fill of an agent's bar: running amber, so it reads apart from the cyan accent; the rest as the state.
export const barColor = (state: AgentState): string => (state === 'running' ? '#fbbf24' : stateColor[state])

// `3▶ 2! 6✓ 1✗`: running (waiting and stuck included), those needing you, done, failed.
// `all` keeps the zero counts too, each in its own colour (the band and the pane header); without it only ▶ and ✓ are always there.
export const tally = (c: Record<AgentState, number>, all = false) => {
  const run = c.running + c.waiting + c.stuck
  const wait = c.waiting + c.stuck
  return [
    { text: `${run}▶`, color: ACCENT, bold: true },
    ...(all || wait > 0 ? [{ text: `${wait}!`, color: stateColor.waiting, bold: true }] : []),
    { text: `${c.done}✓`, color: stateColor.done, bold: false },
    ...(all || c.failed > 0 ? [{ text: `${c.failed}✗`, color: stateColor.failed, bold: false }] : []),
  ]
}
