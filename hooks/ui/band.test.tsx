import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { onSpawn } from '../lib/agents'
import type { Agents } from '../lib/agents'
import { CELL_PX, track, trackTerminal, barSvg } from './look'

const BAND = {
  plugin: 'usage-dashboard',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 12,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 12 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const
// The terminal's band is under the prompt unless the settings say otherwise; these tests draw it above.
const ABOVE = { position: 'above' }
const NOW = 1_000_000

test('band with no agents and no usage', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /🧊 cold/ })).toBeDefined()
    // With no agents the widget stays, dim, so the pane is a press away.
    expect((await ui.find({ key: 'agents' }))?.text).toBe('🤖 0▶ 0! 0✓ 0✗')
    expect(await ui.find({ key: 'gear' })).toBeDefined()
    await ui.unmount()
  }
})

test('the agents widget with no agents, in its state colours, opens the Agents pane', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  const opened: unknown[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(JSON.stringify(await ui.find({ key: 'agents' }))).not.toContain('"dimColor":true')
    await ui.press({ key: 'agents' })
    await ui.unmount()
  }
  expect(opened).toHaveLength(2)
  expect(opened[0]).toMatchObject({ id: 'dashboard-agents' })
})

test('band shows context as tokens of the window, and a pressed cache figure shows the session line', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 206_000, window: 400_000, percent: 52 },
      cost: { usd: 4.1 },
      promptCache: { isWarm: true, expiresAt: NOW + 60_000 * 43, ttl: '1h' },
    },
  }))
  // The terminal draws ▰▱ glyphs, 1 column each, the fill in the level colour and the track dim; the
  // desktop a thin rounded Svg bar beside the figure.
  const term = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /🧠 206k\/400k/ })).toBeDefined()
  const runs = ((await term.find({ type: 'Text', text: /🧠/ }))?.children ?? []).filter(
    (c): c is { props: { color?: string }; children: string[] } => typeof c === 'object' && c !== null && 'props' in c,
  )
  const glyphs = runs.filter(r => /^[▰▱]+$/.test(r.children.join('')))
  expect(glyphs.map(r => r.props.color)).toEqual(['#4ade80', trackTerminal()])
  expect(glyphs.map(r => r.children.join(''))).toEqual(['▰▰▰', '▱▱▱'])
  await term.unmount()

  const desk = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desk.find({ type: 'Text', text: /🧠 206k\/400k/ })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /▰|▱/ })).toBeUndefined()
  const svg = (await desk.find({ type: 'Svg' }))?.props as { source: string } | undefined
  expect(svg?.source).toBe(barSvg(Array.from({ length: 10 }, (_, i) => i < 5), '#4ade80'))
  expect(svg?.source).toContain(`width="${10 * CELL_PX}"`)
  expect(svg?.source).toContain(`fill="${track()}"`)
  await desk.unmount()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /^session / })).toBeUndefined()
    await ui.press({ key: 'cacheTimer' })
    expect(await ui.find({ type: 'Text', text: /^session \$4\.10 · cache saved \$0\.00$/ })).toBeDefined()
    await ui.press({ key: 'cacheTimer' })
    await ui.unmount()
  }
})

const seeded = (): Agents => {
  const base = { type: 'general-purpose', kind: 'subagent', promptIndex: 0, now: 1000 } as const
  const a = onSpawn({}, { ...base, id: 'a1', title: 'Read the code' })
  const b = onSpawn(a, { ...base, id: 'a2', title: 'Write the test' })
  return { ...b, a2: { ...(b.a2 as Agents[string]), endedAt: 2000 } }
}

test('band counts a running and a finished agent', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) =>
    e.key === 'agents' ? { value: { value: seeded(), version: 1 } } : { value: { value: undefined, version: 0 } },
  )
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ key: 'agents' }))?.text).toMatch(/^🤖 1▶ 1! 1✓ 0✗ {2}💵 \$0\.00 {2}0$/)
    await ui.unmount()
  }
})

test('band counts only the recent prompt groups', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  const base = { type: 'general-purpose', kind: 'subagent', now: 1000 } as const
  let a = onSpawn({}, { ...base, id: 'old', title: 'Old', promptIndex: 1 })
  a = onSpawn(a, { ...base, id: 'new', title: 'New', promptIndex: 2 })
  a = {
    ...a,
    old: { ...(a.old as Agents[string]), endedAt: NOW - 600_000 },
    new: { ...(a.new as Agents[string]), endedAt: NOW - 60_000 },
  }
  on('state.get', (_, e) =>
    e.key === 'agents' ? { value: { value: a, version: 1 } } : { value: { value: undefined, version: 0 } },
  )
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ key: 'agents' }))?.text).toMatch(/^🤖 0▶ 0! 1✓ 0✗ {2}💵/)
  await ui.unmount()
})

test('the minimal preset has no project', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? { preset: 'minimal', position: 'above' } : undefined }))
  on('session.root', () => ({ value: '/work/demo' }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /📁/ })).toBeUndefined()
  await ui.unmount()
})

test('the full preset links the project folder', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('session.root', () => ({ value: '/work/demo' }))
  // The desktop draws a file:// link as plain text, so only the terminal keeps a Link.
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Link', text: /📁 demo/ })).toBeDefined()
  await ui.unmount()
})

test('a spawned agent is counted when it starts, and done when its turn completes', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'a1' }))
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_, e) => ({ text: e.answer }))

  await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'Look around.',
    description: 'Look around',
    subagentType: 'Explore',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-sonnet-5-5',
    background: false,
    fork: false,
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ key: 'agents' }))?.text).toMatch(/^🤖 1▶/)

  await $.tool.call({ tool: 'Bash', command: 'ls   -la\nfoo', agentId: 'a1' })
  expect((await ui.find({ key: 'agents' }))?.text).toMatch(/^🤖 1▶/)

  await $.turn.complete({ answer: 'Found it.', durationMs: 5, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer' })
  expect((await ui.find({ key: 'agents' }))?.text).toMatch(/^🤖 0▶ 0! 1✓/)
  await ui.unmount()
})

test('the desktop band draws its card in the mono face, the terminal does not', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  const mono = async (surface: 'terminal' | 'desktop') => {
    const ui = await $.ui.mount({ ...BAND, surface })
    const drawn = JSON.stringify(await ui.drawn())
    await ui.unmount()
    return drawn.includes('"mono":true')
  }
  expect(await mono('desktop')).toBe(true)
  expect(await mono('terminal')).toBe(false)
})

const SEEN = {
  last: { at: 5, ttl: '1h', isTtlKnown: true, model: 'claude-sonnet-5-5', effort: 'medium', ctx: 9000 },
  turn: { steps: 3, outTokens: 1200, shownTokens: 20, resultTokens: 5000, usd: 0.5, model: 'claude-sonnet-5-5', effort: 'medium' },
}

test('a fresh session draws the model, the last prompt and a cold cache from the store', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? SEEN : e.key === 'settings' ? ABOVE : undefined }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /✨ Sonnet 5\.5 Med/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /🔁3 💬1\.2k 🔧5\.0k 💵\$0\.50/ })).toBeDefined()
    expect((await ui.find({ key: 'cacheTimer' }))?.text).toBe('🧊 cold')
    await ui.unmount()
  }
})

test('the current model shows with no stored turn, with the last effort even from another model', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? SEEN : e.key === 'settings' ? ABOVE : undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /✨ Opus 5\.5 Med/ })).toBeDefined()
  await ui.unmount()
})

test('the previous prompt stays drawn until the next one takes its first step', async ($, on) => {
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e) => ({
    value: { value: e.key === 'lastTurn' ? SEEN.turn : undefined, version: e.key === 'lastTurn' ? 1 : 0 },
  }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /🔁3 💬1\.2k/ })).toBeDefined()
  await ui.unmount()
})

const NARROW_SEEN = {
  last: { at: 5, ttl: '1h', isTtlKnown: true, model: 'claude-sonnet-5-5', effort: 'medium', ctx: 9000 },
  turn: SEEN.turn,
}

test('a narrow band cuts the model, effort and project with an ellipsis and wraps its widgets', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? NARROW_SEEN : e.key === 'settings' ? ABOVE : undefined }))
  on('session.root', () => ({ value: '/work/a-very-long-project-folder-name' }))
  const at = (bodyColumns: number) => ({ ...BAND, props: { ...BAND.props, bodyColumns } })
  for (const surface of SURFACES) {
    const wide = await $.ui.mount({ ...BAND, surface })
    expect(await wide.find({ type: 'Text', text: /✨ Sonnet 5\.5 Medium$/ })).toBeDefined()
    // The desktop draws a file:// link as plain text.
    const folder = async (ui: typeof wide) => (await ui.find({ type: 'Link' }))?.text ?? (await ui.find({ type: 'Text', text: /📁/ }))?.text
    expect(await folder(wide)).toBe('📁 a-very-long-project-folder-name')
    await wide.unmount()

    // 23 columns: 16 for a widget. "✨ " leaves 13 for "Sonnet 5.5 Med": the effort goes first.
    const narrow = await $.ui.mount({ ...at(23), surface })
    expect((await narrow.find({ type: 'Text', text: /✨/ }))?.text).toBe('✨ Sonnet 5.5 M…')
    expect(await folder(narrow)).toBe('📁 a-very-long-…')
    // The row wraps its widgets, and each Text ends in an ellipsis when the engine runs out of room.
    expect(JSON.stringify(await narrow.drawn())).toContain('"flexWrap":"wrap"')
    expect(JSON.stringify(await narrow.drawn())).toContain('"wrap":"truncate-end"')
    await narrow.unmount()

    // 17 columns: 10 for a widget, so "✨ " leaves 7 and the model's own letters go.
    const tiny = await $.ui.mount({ ...at(17), surface })
    expect((await tiny.find({ type: 'Text', text: /✨/ }))?.text).toBe('✨ Sonnet…')
    await tiny.unmount()
  }
})

test('the figures of one widget are split by plain spaces, no dot', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? SEEN : e.key === 'settings' ? ABOVE : undefined }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^🔁/ }))?.text).toBe('🔁3 💬1.2k 🔧5.0k 💵$0.50')
    expect(JSON.stringify(await ui.drawn())).not.toMatch(/"(gap|columnGap|marginX|marginLeft|marginRight)"/)
    await ui.unmount()
  }
})

const HINT = {
  plugin: 'usage-dashboard',
  component: 'PromptHint',
  requestId: 'hint',
  props: { isDraft: false, isWorking: false, hint: '? for shortcuts' },
} as const

test('on the terminal the band sits under the prompt by default, in the hint line', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  const above = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await above.find({ key: 'cacheTimer' })).toBeUndefined()
  await above.unmount()
  const below = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await below.find({ key: 'cacheTimer' }))?.text).toBe('🧊 cold')
  expect(await below.find({ key: 'gear' })).toBeDefined()
  await below.unmount()
})

test('with the position set to above, the terminal band is above the prompt and the hint line is the engine\'s', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  const above = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await above.find({ key: 'cacheTimer' })).toBeDefined()
  await above.unmount()
  const below = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await below.find({ key: 'cacheTimer' })).toBeUndefined()
  await below.unmount()
})

test('the desktop band stays above the prompt whatever the position', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  const above = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await above.find({ key: 'cacheTimer' })).toBeDefined()
  await above.unmount()
})

const GATEWAY = 'http://127.0.0.1:4000'
const usageOf = (usd: number, cap?: number) =>
  JSON.stringify([{ date: '1970-01-01', models: [{ model: 'claude-opus', costUsd: usd }], ...(cap === undefined ? {} : { dailyCapUsd: cap }) }])

// A world where the gateway answers `body` (a 502 for null) and `urls` collects what was asked of it.
function gatewayWorld(on: On, baseUrl: string | undefined, body: string | null, urls: string[] = []) {
  const clock = mock.clock(on, { now: NOW })
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  mock.env(on, { ...(baseUrl === undefined ? {} : { ANTHROPIC_BASE_URL: baseUrl }), ANTHROPIC_AUTH_TOKEN: 'tok' })
  on('http.fetch', (_, e) => {
    urls.push(e.url)
    return { value: { ok: body !== null, status: body === null ? 502 : 200, headers: {}, text: body ?? '' } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('agent.list', () => ({ value: [] }))
  return clock
}

// Starts the chat; its first one-second tick asks the gateway.
async function started($: Engine, clock: { advance: (ms: number) => Promise<unknown> }) {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
}

// The widget's text, and the drawn tree to look for colours in.
async function dayCostOf(ui: { find: Function; drawn: Function }) {
  const text = ((await ui.find({ type: 'Text', text: /^💰 \$\d/ })) as { text: string } | undefined)?.text?.trimEnd()
  return { text, drawn: JSON.stringify(await ui.drawn()) }
}

test('the day cost shows the gateway spend against the daily cap, in a gauge', async ($, on) => {
  const urls: string[] = []
  const clock = gatewayWorld(on, GATEWAY, usageOf(39.6, 49), urls)
  await started($, clock)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const { text, drawn } = await dayCostOf(ui)
    expect(text).toMatch(/^💰 \$39\.60\/\$49/)
    // 80.8% of the cap: the orange tier, as the context's meter.
    expect(drawn).toContain('#fb923c')
    await ui.unmount()
  }
  expect(urls).toHaveLength(1)
  expect(urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:4000\/usage\?from=1970-01-01T00:00:00Z&to=/)
})

const tierTest = (usd: number, fill: string, expected: string) => async ($: Engine, on: On) => {
  const clock = gatewayWorld(on, GATEWAY, usageOf(usd, 49))
  await started($, clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const got = await dayCostOf(ui)
  expect(got.text).toMatch(new RegExp(`^${expected.replace(/\$/g, '\\$')}`))
  expect(got.drawn).toContain(fill)
  await ui.unmount()
}

test('the day cost is green under 70% of the cap', tierTest(10, '#4ade80', '💰 $10.00/$49'))
test('the day cost is red from 90% of the cap', tierTest(45, '#f85149', '💰 $45.00/$49'))
test('at the cap the meter is full and red', tierTest(49, '#f85149', '💰 $49.00/$49'))

test('with no daily cap the day cost is the green figure alone', async ($, on) => {
  const clock = gatewayWorld(on, GATEWAY, usageOf(39.6))
  await started($, clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const { text, drawn } = await dayCostOf(ui)
  expect(text).toBe('💰 $39.60')
  expect(drawn).toContain('"color":"#4ade80"')
  await ui.unmount()
})

test('the day cost draws nothing off the gateway, and does not ask it', async ($, on) => {
  const urls: string[] = []
  const clock = gatewayWorld(on, 'https://api.anthropic.com', usageOf(39.6, 49), urls)
  await started($, clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ key: 'cacheTimer' })).toBeDefined()
  expect((await dayCostOf(ui)).text).toBeUndefined()
  await ui.unmount()
  expect(urls).toEqual([])
})

test('with no base URL at all the day cost draws nothing', async ($, on) => {
  const urls: string[] = []
  const clock = gatewayWorld(on, undefined, usageOf(39.6, 49), urls)
  await started($, clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await dayCostOf(ui)).text).toBeUndefined()
  await ui.unmount()
  expect(urls).toEqual([])
})

test('a gateway that fails draws no day cost, and is not asked again within the minute', async ($, on) => {
  const urls: string[] = []
  const clock = gatewayWorld(on, GATEWAY, null, urls)
  await started($, clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ key: 'cacheTimer' })).toBeDefined()
  expect((await dayCostOf(ui)).text).toBeUndefined()
  await ui.unmount()
  await clock.advance(30_000)
  expect(urls).toHaveLength(1)
})

test('the day cost is asked once a minute however often the band draws', async ($, on) => {
  const urls: string[] = []
  const clock = gatewayWorld(on, GATEWAY, usageOf(5, 49), urls)
  await started($, clock)
  for (let i = 0; i < 3; i++) await (await $.ui.mount({ ...BAND, surface: 'terminal' })).unmount()
  expect(urls).toHaveLength(1)
  await clock.advance(61_000)
  expect(urls).toHaveLength(2)
})
