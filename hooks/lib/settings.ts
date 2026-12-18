import type { Appearance } from './appearance'

export type WidgetId =
  | 'cacheTimer'
  | 'cachePrice'
  | 'ctx'
  | 'model'
  | 'agents'
  | 'lastPrompt'
  | 'project'
  | 'hint'
  | 'weekly'
  | 'dayCost'
// One place in the band: a widget and whether it is shown. Off ones keep their place.
export type Slot = { id: WidgetId; on: boolean }
export type Layout = Slot[][]
export type AlertKind = 'reply' | 'agentDone' | 'agentFailed' | 'needs' | 'stuck' | 'allDone' | 'stopped'
export type Settings = {
  preset: 'full' | 'compact' | 'minimal' | 'custom'
  // The terminal's band sits under the prompt or above it; the desktop's is always above.
  position: 'above' | 'below'
  // The colour set: Claude Code's own theme (auto), or always dark or light.
  appearance: Appearance
  custom: Layout
  // The plan line above the band, drawn while the main chat reports a plan. It has no place in the layout.
  plan: boolean
  rowFields: {
    model: boolean
    effort: boolean
    progress: boolean
    tokens: boolean
    cost: boolean
    elapsed: boolean
  }
  progressScope: 'all' | 'notQuick'
  alerts: Record<AlertKind, boolean>
  ding: boolean
  filter: 'all' | 'running' | 'failed' | 'finished'
  sort: 'started' | 'cost' | 'tokens' | 'elapsed'
}

export const WIDGET_IDS: readonly WidgetId[] = [
  'cacheTimer', 'cachePrice', 'ctx', 'model', 'agents', 'lastPrompt', 'project', 'hint', 'weekly', 'dayCost',
]

// Every preset places all the widgets; only the lines and the on flags differ.
const layoutOn = (lines: WidgetId[][], on: WidgetId[]): Layout =>
  lines.map(row => row.map(id => ({ id, on: on.includes(id) })))

const FULL_LINES: WidgetId[][] = [
  ['cacheTimer', 'cachePrice', 'ctx', 'model'],
  ['agents', 'hint', 'weekly', 'dayCost'],
  ['lastPrompt', 'project'],
]

export const PRESETS: Record<'full' | 'compact' | 'minimal', Layout> = {
  full: layoutOn(FULL_LINES, ['cacheTimer', 'cachePrice', 'ctx', 'model', 'agents', 'lastPrompt', 'project', 'dayCost']),
  compact: layoutOn(FULL_LINES, ['cacheTimer', 'cachePrice', 'ctx', 'model', 'agents']),
  minimal: layoutOn(
    [['cacheTimer', 'ctx', 'agents'], ['cachePrice', 'model', 'hint'], ['lastPrompt', 'project', 'weekly', 'dayCost']],
    ['cacheTimer', 'ctx', 'agents'],
  ),
}

const copyLayout = (l: Layout): Layout => l.map(row => row.map(slot => ({ ...slot })))

export const DEFAULTS: Settings = {
  preset: 'full',
  position: 'below',
  appearance: 'auto',
  custom: copyLayout(PRESETS.full),
  plan: false,
  rowFields: { model: true, effort: true, progress: true, tokens: true, cost: true, elapsed: true },
  progressScope: 'notQuick',
  alerts: { reply: true, agentDone: true, agentFailed: true, needs: true, stuck: true, allDone: true, stopped: true },
  ding: true,
  filter: 'all',
  sort: 'started',
}

export const layoutOf = (s: Settings): Layout => (s.preset === 'custom' ? s.custom : PRESETS[s.preset])

// What the band draws: the widgets that are on, line by line, without the empty lines.
export const bandLines = (s: Settings): WidgetId[][] =>
  layoutOf(s)
    .map(row => row.filter(slot => slot.on).map(slot => slot.id))
    .filter(row => row.length > 0)

const asCustom = (s: Settings, layout: Layout): Settings => ({ ...s, preset: 'custom', custom: layout })

// Switches a widget on or off where it stands.
export function toggleWidget(s: Settings, id: WidgetId): Settings {
  const layout = copyLayout(layoutOf(s))
  for (const slot of layout.flat()) if (slot.id === id) slot.on = !slot.on
  return asCustom(s, layout)
}

export type Way = 'left' | 'right' | 'up' | 'down'

// Left and right swap a widget with its neighbour on the line. Up and down move it to the line above or below, at
// the same place or at the end of a shorter line, and swap nothing.
export function moveWidget(s: Settings, id: WidgetId, way: Way): Settings {
  const layout = copyLayout(layoutOf(s))
  const r = layout.findIndex(row => row.some(slot => slot.id === id))
  if (r < 0) return s
  const row = layout[r]!
  const i = row.findIndex(slot => slot.id === id)
  if (way === 'left' || way === 'right') {
    const j = i + (way === 'left' ? -1 : 1)
    const there = row[j]
    if (there === undefined) return s
    row[j] = row[i]!
    row[i] = there
    return asCustom(s, layout)
  }
  const target = layout[r + (way === 'up' ? -1 : 1)]
  if (target === undefined) return s
  const [moved] = row.splice(i, 1)
  target.splice(Math.min(i, target.length), 0, moved!)
  return asCustom(s, layout)
}

const ALERTS = Object.keys(DEFAULTS.alerts) as AlertKind[]
const ROW_FIELDS = Object.keys(DEFAULTS.rowFields) as (keyof Settings['rowFields'])[]

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)

const isWidget = (v: unknown): v is WidgetId => WIDGET_IDS.includes(v as WidgetId)

// A stored layout is slots, or the plain id lists of an older version (each one on). Unknown ids go, a repeat
// goes, and a widget the layout lacks is added off at the end of the last line.
function migrateLayout(raw: unknown[]): Layout {
  const seen = new Set<WidgetId>()
  const layout: Layout = []
  for (const row of raw) {
    if (!Array.isArray(row)) continue
    const slots: Slot[] = []
    for (const item of row) {
      const id = isObj(item) ? item.id : item
      if (!isWidget(id) || seen.has(id)) continue
      seen.add(id)
      slots.push({ id, on: isObj(item) ? bool(item.on, true) : true })
    }
    if (slots.length > 0) layout.push(slots)
  }
  const missing = WIDGET_IDS.filter(id => !seen.has(id)).map((id): Slot => ({ id, on: false }))
  if (missing.length > 0) {
    if (layout.length === 0) layout.push([])
    layout[layout.length - 1]!.push(...missing)
  }
  return layout
}

// Stored settings may come from an older or broken version: every field falls back on its own.
export function normalizeSettings(raw: unknown): Settings {
  const r = isObj(raw) ? raw : {}
  const rf = isObj(r.rowFields) ? r.rowFields : {}
  const al = isObj(r.alerts) ? r.alerts : {}
  const custom = Array.isArray(r.custom) ? migrateLayout(r.custom) : copyLayout(DEFAULTS.custom)
  return {
    preset: oneOf(r.preset, ['full', 'compact', 'minimal', 'custom'], DEFAULTS.preset),
    position: oneOf(r.position, ['above', 'below'], DEFAULTS.position),
    appearance: oneOf(r.appearance, ['auto', 'dark', 'light'], DEFAULTS.appearance),
    custom,
    plan: bool(r.plan, DEFAULTS.plan),
    rowFields: Object.fromEntries(ROW_FIELDS.map(f => [f, bool(rf[f], DEFAULTS.rowFields[f])])) as Settings['rowFields'],
    progressScope: oneOf(r.progressScope, ['all', 'notQuick'], DEFAULTS.progressScope),
    alerts: Object.fromEntries(ALERTS.map(a => [a, bool(al[a], DEFAULTS.alerts[a])])) as Settings['alerts'],
    ding: bool(r.ding, DEFAULTS.ding),
    filter: oneOf(r.filter, ['all', 'running', 'failed', 'finished'], DEFAULTS.filter),
    sort: oneOf(r.sort, ['started', 'cost', 'tokens', 'elapsed'], DEFAULTS.sort),
  }
}
