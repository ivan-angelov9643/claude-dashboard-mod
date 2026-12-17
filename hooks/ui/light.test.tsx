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
  plugin: 'usage-dashboard',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const
const pane = (requestId: string, bodyColumns: number) =>
  ({
    plugin: 'usage-dashboard',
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

const world = (on: On, held: Record<string, unknown> = {}) => {
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) => ({ value: { value: held[e.key], version: held[e.key] === undefined ? 0 : 1 } }))
  on('state.set', (_, e) => {
    held[e.key] = e.value
    return { value: { isSet: true, version: 1 } }
  })
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? { position: 'above' } : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 330_000, window: 400_000, percent: 82 },
      cost: { usd: 4.1 },
      promptCache: { isWarm: true, expiresAt: NOW + 30_000, ttl: '1h' },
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

// The engine loads the plugin's own copy of the palette module, so a scheme set from a test reaches only the test's
// copy: the engine renders below check the dark default, and the light set is checked through the same helpers the
// components draw with. (A real switch has to be called from inside the hooks module, not from outside.)
const mountDark = (name: string, make: () => object, seed?: Record<string, unknown>) =>
  test(`dark: ${name} draws only the dark palette`, async ($, on) => {
    world(on, seed)
    for (const surface of SURFACES) {
      const ui = await ($.ui.mount as (a: unknown) => Promise<{ drawn: () => Promise<unknown>; unmount: () => Promise<void> }>)({ ...make(), surface })
      const stray = hexesIn(await ui.drawn()).filter(h => !allowed('dark').has(h))
      expect(stray, `${surface}: ${stray.join(' ')}`).toEqual([])
      await ui.unmount()
    }
  })

mountDark('the band', () => BAND)
mountDark('the agents pane', () => pane('dashboard-agents', 70), { agents: agents() })
mountDark('the settings pane', () => pane('dashboard-settings', 70))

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
