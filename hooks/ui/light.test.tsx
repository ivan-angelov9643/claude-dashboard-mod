import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { AgentRec, Agents } from '../lib/agents'
import { effortLabel, levelColor, modelLabel } from '../lib/format'
import { PALETTES, setScheme } from '../lib/palette'
import type { Scheme } from '../lib/palette'
import { WIDGET_IDS } from '../lib/settings'
import { sampleOf } from './chip-segments'
import { barColor, barRuns, barSvg, frame, stateColor, tally } from './look'

// Draws the band, the agents pane and the settings pane in each scheme and looks at every colour in what came out:
// each must belong to that scheme's palette. A hex left in a component (or a colour read from the other set)
// would show here, long before anyone saw white-on-white.

const NOW = 1_000_000
const SURFACES = ['terminal', 'desktop'] as const

const BAND = {
  plugin: 'dashboard',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const
const pane = (requestId: string, bodyColumns: number) =>
  ({
    plugin: 'dashboard',
    component: 'Pane',
    requestId,
    props: { title: requestId, isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  }) as const

const rec = (o: Partial<AgentRec> & { id: string }): AgentRec => ({
  title: o.id,
  type: 'general-purpose',
  kind: 'subagent',
  promptIndex: 0,
  startedAt: 400_000,
  lastStepAt: NOW,
  status: 'running',
  steps: 0,
  tokens: 0,
  usd: 0,
  ...o,
})
// One agent in each state the pane colours: running with a plan, waiting for permission, done, failed.
const agents = (): Agents =>
  Object.fromEntries(
    [
      rec({ id: 'run', model: 'claude-sonnet-5-5', effort: 'low', plan: { done: 1, total: 3, step: 'Reading' }, tokens: 1200, usd: 0.4 }),
      rec({ id: 'wait', model: 'claude-opus-5-5', effort: 'max', needs: 'Bash', tokens: 90, usd: 0.1 }),
      rec({ id: 'done', model: 'claude-haiku-5-5', effort: 'high', endedAt: NOW - 1000, status: 'completed', tokens: 80, usd: 0.01 }),
      rec({ id: 'bad', model: 'claude-opus-5-5', effort: 'xhigh', endedAt: NOW - 1000, failed: true, tokens: 80, usd: 0.01 }),
    ].map(r => [r.id, r]),
  )

type Held = Record<string, unknown>
// `theme` is the value of Claude Code's /config `theme` row; the clock moves on at every read, so the mod's
// 4-second cache of that row never answers from an earlier test.
let tick = NOW
type Spy = { stored?: Record<string, unknown>; invalidated?: unknown[] }
const world = (on: On, held: Held | undefined, settings: object = { position: 'above' }, theme?: string | (() => string), spy: Spy = {}) => {
  on('clock.now', () => ({ value: (tick += 10_000) }))
  on('config.list', () => ({ value: theme === undefined ? [] : [{ key: 'theme', label: 'Theme', kind: 'text' as const, value: typeof theme === 'function' ? theme() : theme, provider: { plugin: 'engine', tier: 'user' as const }, isLocked: false }] }))
  on('ui.invalidate', (_, e) => {
    spy.invalidated?.push(e)
    return { value: undefined }
  })
  // Without a seed the engine's own state runs, which redraws a pane when an atom changes.
  const versions: Record<string, number> = {}
  if (held) on('state.get', (_, e) => ({ value: { value: held[e.key], version: versions[e.key] ?? 0 } }))
  if (held) on('state.set', (_, e) => {
    held[e.key] = e.value
    const version = (versions[e.key] ?? 0) + 1
    versions[e.key] = version
    return { value: { isSet: true as const, version } }
  })
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? settings : undefined }))
  on('store.set', (_, e) => {
    if (spy.stored) spy.stored[e.key] = e.value
    return { value: undefined }
  })
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 330_000, window: 400_000, percent: 82 },
      cost: { usd: 4.1 },
      promptCache: { isWarm: true, expiresAt: tick + 30_000, ttl: '1h' },
    },
  }))
}

const hexesIn = (drawn: unknown) => [...new Set(JSON.stringify(drawn).match(/#[0-9a-fA-F]{6,8}\b/g) ?? [])].map(h => h.toLowerCase())

const allowed = (scheme: Scheme) => {
  const p = PALETTES[scheme]
  const out = new Set<string>()
  for (const v of Object.values(p)) for (const hex of Array.isArray(v) ? v : [v]) out.add(hex.toLowerCase())
  out.add(`${p.accent}55`.toLowerCase()) // the card's border: the accent at a third
  return out
}

type Mount = (a: unknown) => Promise<{ drawn: () => Promise<unknown>; unmount: () => Promise<void> }>

// The engine loads the plugin's own copy of the palette module, so the scheme is chosen the way a person chooses it:
// by the setting in the store, or on Auto by Claude Code's theme row. Each tree is checked colour by colour.
const drawsOnly = (name: string, scheme: Scheme, make: () => object, o: { seed?: Held; settings?: object; theme?: string }) =>
  test(`${name} draws only the ${scheme} palette`, async ($, on) => {
    world(on, o.seed, { position: 'above', ...o.settings }, o.theme)
    for (const surface of SURFACES) {
      const ui = await ($.ui.mount as Mount)({ ...make(), surface })
      const stray = hexesIn(await ui.drawn()).filter(h => !allowed(scheme).has(h))
      expect(stray, `${surface}: ${stray.join(' ')}`).toEqual([])
      await ui.unmount()
    }
  })

const SURFACE_UNDER_TEST: [string, () => object, Held?][] = [
  ['the band', () => BAND],
  ['the agents pane', () => pane('dashboard-agents', 70), { agents: agents() }],
  ['the settings pane', () => pane('dashboard-settings', 70)],
]
for (const [name, make, seed] of SURFACE_UNDER_TEST) {
  drawsOnly(`dark by default: ${name}`, 'dark', make, { seed })
  drawsOnly(`appearance light: ${name}`, 'light', make, { seed, settings: { appearance: 'light' } })
  drawsOnly(`appearance dark ignores a light theme: ${name}`, 'dark', make, { seed, settings: { appearance: 'dark' }, theme: 'light' })
  drawsOnly(`auto follows a light theme: ${name}`, 'light', make, { seed, settings: { appearance: 'auto' }, theme: 'light-ansi' })
  drawsOnly(`auto follows a dark theme: ${name}`, 'dark', make, { seed, settings: { appearance: 'auto' }, theme: 'dark-daltonized' })
  drawsOnly(`auto with an unresolved theme is dark: ${name}`, 'dark', make, { seed, settings: { appearance: 'auto' }, theme: 'auto' })
}

test('on Auto a change of Claude Code\'s theme redraws the app', async ($, on) => {
  let theme = 'dark'
  const invalidated: unknown[] = []
  world(on, undefined, { position: 'above', appearance: 'auto' }, () => theme, { invalidated })
  const first = await ($.ui.mount as Mount)({ ...BAND, surface: 'desktop' })
  expect(hexesIn(await first.drawn()).filter(h => !allowed('dark').has(h))).toEqual([])
  await first.unmount()
  expect(invalidated).toHaveLength(0)
  // The theme flips: the next draw is light, and it asked for a redraw so the rest of the app follows.
  theme = 'light'
  const second = await ($.ui.mount as Mount)({ ...BAND, surface: 'desktop' })
  expect(hexesIn(await second.drawn()).filter(h => !allowed('light').has(h))).toEqual([])
  expect(invalidated.length).toBeGreaterThan(0)
  await second.unmount()
})

test('the settings pane previews the chosen colours before Save, and Save keeps them', async ($, on) => {
  const stored: Record<string, unknown> = {}
  world(on, undefined, { position: 'above', appearance: 'dark' }, undefined, { stored })
  // The theme row is the desktop app's alone.
  for (const surface of ['desktop'] as const) {
    delete stored.settings
    const ui = await ($.ui.mount as Mount)({ ...pane('dashboard-settings', 70), surface })
    expect(hexesIn(await ui.drawn()).every(h => allowed('dark').has(h))).toBe(true)
    const press = (u: unknown, key: string) => (u as { press: (q: { key: string }) => Promise<void> }).press({ key })
    await (ui as unknown as { pointer: (q: object) => Promise<void> }).pointer({ type: 'down', x: 1, y: 0, button: 'left', in: 'o-appearance-light' })
    // The draft alone: nothing is saved, and the pane already draws in the light colours.
    expect(stored.settings).toBeUndefined()
    const drawn = hexesIn(await ui.drawn())
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn.filter(h => !allowed('light').has(h))).toEqual([])
    await press(ui, 'save')
    expect(stored.settings).toMatchObject({ appearance: 'light' })
    await ui.unmount()
  }
})

test('light: every helper the components draw colour with answers from the light palette', () => {
  setScheme('light')
  try {
    const seen: string[] = []
    for (const surface of SURFACES) {
      seen.push(...hexesIn(WIDGET_IDS.map(id => sampleOf(id, surface))))
      seen.push(...hexesIn(frame(surface)))
      seen.push(...hexesIn(barRuns(surface, [true, true, false, false], levelColor(0.5))))
    }
    seen.push(...hexesIn(barSvg([true, false, true, false], barColor('running'))))
    for (const state of ['running', 'waiting', 'stuck', 'done', 'failed', 'stopped', 'idle'] as const) {
      seen.push(stateColor(state), barColor(state))
    }
    seen.push(...hexesIn(tally({ running: 1, waiting: 1, stuck: 0, done: 1, failed: 1, stopped: 0, idle: 0 }, true)))
    for (const p of [0, 0.6, 0.8, 0.9]) seen.push(levelColor(p))
    for (const m of ['opus', 'sonnet', 'haiku']) seen.push(modelLabel(`claude-${m}-5-5`).color as string)
    for (const e of ['low', 'high', 'xhigh', 'max']) seen.push(effortLabel(e, true).color as string)
    const stray = [...new Set(seen.map(h => h.toLowerCase()))].filter(h => !allowed('light').has(h))
    expect(stray).toEqual([])
    // And it is not the dark set: no dark-only colour got through.
    const darkOnly = Object.values(PALETTES.dark).flat().map(h => h.toLowerCase()).filter(h => !allowed('light').has(h))
    expect(seen.map(h => h.toLowerCase()).filter(h => darkOnly.includes(h))).toEqual([])
    expect(seen.length).toBeGreaterThan(30)
  } finally {
    setScheme('dark')
  }
})
