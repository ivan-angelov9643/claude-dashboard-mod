import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { onSpawn } from '../lib/agents'
import type { Agents } from '../lib/agents'
import { CELL_PX, track, trackTerminal, barSvg } from './look'

const BAND = {
  plugin: 'dashboard',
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
  expect(await term.find({ type: 'Text', text: /^🧠/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^206k\/400k$/ })).toBeDefined()
  const fill = await term.find({ type: 'Text', text: /^▰+$/ })
  const rest = await term.find({ type: 'Text', text: /^▱+$/ })
  expect([fill?.props.color, rest?.props.color]).toEqual(['#4ade80', trackTerminal()])
  expect([fill?.text, rest?.text]).toEqual(['▰▰▰', '▱▱▱'])
  await term.unmount()

  const desk = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desk.find({ type: 'Text', text: /^206k\/400k$/ })).toBeDefined()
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
    expect(await ui.find({ type: 'Text', text: /^Sonnet 5\.5$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Med/ })).toBeDefined()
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
  expect(await ui.find({ type: 'Text', text: /^Opus 5\.5$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Med/ })).toBeDefined()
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
    expect(await wide.find({ type: 'Text', text: /^Sonnet 5\.5$/ })).toBeDefined()
    expect(await wide.find({ type: 'Text', text: /^Medium$/ })).toBeDefined()
    // The desktop draws a file:// link as plain text.
    const folder = async (ui: typeof wide) => (await ui.find({ type: 'Link' }))?.text ?? (await ui.find({ type: 'Text', text: /📁/ }))?.text
    expect(await folder(wide)).toBe('📁 a-very-long-project-folder-name')
    await wide.unmount()

    // 23 columns: 16 for a widget. "✨ " leaves 13 for "Sonnet 5.5 Med": the effort goes first.
    const narrow = await $.ui.mount({ ...at(23), surface })
    expect(await narrow.find({ type: 'Text', text: /^Sonnet 5\.5$/ })).toBeDefined()
    expect(await narrow.find({ type: 'Text', text: /^M…$/ })).toBeDefined()
    expect(await folder(narrow)).toBe('📁 a-very-long-…')
    // The row wraps its widgets, and each Text ends in an ellipsis when the engine runs out of room.
    expect(JSON.stringify(await narrow.drawn())).toContain('"flexWrap":"wrap"')
    expect(JSON.stringify(await narrow.drawn())).toContain('"wrap":"truncate-end"')
    await narrow.unmount()

    // 17 columns: 10 for a widget, so "✨ " leaves 7 and the model's own letters go.
    const tiny = await $.ui.mount({ ...at(17), surface })
    expect(await tiny.find({ type: 'Text', text: /^Sonnet…$/ })).toBeDefined()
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
  plugin: 'dashboard',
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

test('a click on the model sets the next model, a click on the effort runs /effort with the next level', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? SEEN : e.key === 'settings' ? ABOVE : undefined }))
  const row = { key: 'model', label: 'Model', kind: 'choice' as const, value: 'sonnet', options: ['default', 'sonnet', 'opus'], provider: { plugin: 'engine', tier: 'user' as const }, isLocked: false }
  on('config.list', () => ({ value: [row] }))
  const ran: unknown[] = []
  on('command.run', (_, e) => {
    ran.push([e.command, e.args])
    return { text: '' }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'model' })
  await ui.press({ key: 'effort' })
  await ui.press({ key: 'effort' })
  expect(ran).toEqual([['model', 'opus'], ['effort', 'high'], ['effort', 'xhigh']])
  await ui.unmount()
})

test('a model other than the last request starts with a cold cache, though the engine says warm', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? SEEN : e.key === 'settings' ? ABOVE : undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 20_000, window: 200_000, percent: 10 },
      cost: { usd: 1 },
      promptCache: { isWarm: true, expiresAt: NOW + 60_000 * 43, ttl: '1h' },
    },
  }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ key: 'cacheTimer' }))?.text).toBe('🧊 cold')
  await ui.unmount()
})

test('the gateway prefix on the last request model does not make the same model cold', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  const seen = { ...SEEN, last: { ...SEEN.last, model: 'system.ai.claude-opus-5-5' } }
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? seen : e.key === 'settings' ? ABOVE : undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 20_000, window: 200_000, percent: 10 },
      cost: { usd: 1 },
      promptCache: { isWarm: true, expiresAt: NOW + 60_000 * 43, ttl: '1h' },
    },
  }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ key: 'cacheTimer' }))?.text).not.toBe('🧊 cold')
  await ui.unmount()
})

test('the context click sets the next auto-compact window, and the bar measures against it', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'seen' ? SEEN : e.key === 'settings' ? ABOVE : undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 100_000, window: 1_000_000, percent: 10, breakdown: { rawMaxTokens: 400_000 } as never },
      cost: { usd: 1 },
    },
  }))
  on('env.set', () => ({ value: {} }))
  const ran: unknown[] = []
  on('command.run', (_, e) => {
    ran.push([e.command, e.args])
    return { text: '' }
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /^100k\/400k$/ })).toBeDefined()
    await ui.press({ key: 'ctx' })
    await ui.unmount()
  }
  expect(ran).toEqual([
    ['autocompact', '600k'],
    ['autocompact', '600k'],
  ])
})

test('a context past the chosen auto-compact window reads over it with a full bar', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? ABOVE : undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: { tokens: 209_000, window: 1_000_000, percent: 21, breakdown: { rawMaxTokens: 200_000 } as never },
      cost: { usd: 1 },
    },
  }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^209k\/200k$/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^▰+$/ }))?.text).toBe('▰▰▰▰▰▰')
  await ui.unmount()
})

const PROGRESS = 'mcp__dashboard__agent_progress'
const PLAN_ON = { position: 'above', plan: true }

test('the plan is a line of its own on top: the count and bar in a third, the step in the rest, nothing before a plan', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? PLAN_ON : undefined }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /📋/ })).toBeUndefined()
    expect(await $.tool.call({ tool: PROGRESS, done: 2, total: 5, step: 'Reading the code' })).toMatchObject({ result: 'ok' })
    expect(await ui.find({ type: 'Text', text: /^2\/5$/ })).toBeDefined()
    // The step follows the bar after one space.
    expect(await ui.find({ type: 'Text', text: /^ Reading the code$/ })).toBeDefined()
    // The bar is twice the others' length: 12 cells on the terminal, 20 on the desktop.
    if (surface === 'terminal') {
      expect((await ui.find({ type: 'Text', text: /^▰+$/ }))?.text).toBe('▰▰▰▰▰')
      expect((await ui.find({ type: 'Text', text: /^▱+$/ }))?.text).toBe('▱▱▱▱▱▱▱')
    } else {
      expect(JSON.stringify(await ui.find({ type: 'Svg' }))).toContain('plan')
    }
    await $.tool.call({ tool: PROGRESS, done: 0, total: 0 })
    await ui.unmount()
  }
})

test('a finished plan stays 5 minutes, a running one 30 without a report, then the line leaves the band', async ($, on) => {
  let now = NOW
  on('clock.now', () => ({ value: now }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? PLAN_ON : undefined }))
  const gone = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const found = await ui.find({ type: 'Text', text: /📋/ })
    await ui.unmount()
    return found === undefined
  }
  await $.tool.call({ tool: PROGRESS, done: 1, total: 0 })
  expect(await gone()).toBe(true)
  // Over total is capped: the finished bar and its step stay for 5 minutes.
  await $.tool.call({ tool: PROGRESS, done: 9, total: 4, step: 'All done' })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^4\/4$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^ All done$/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^▰+$/ }))?.text).toBe('▰'.repeat(12))
  await ui.unmount()
  now += 4 * 60_000
  expect(await gone()).toBe(false)
  now += 2 * 60_000
  expect(await gone()).toBe(true)
  // A running plan is kept for 30 minutes after its last report.
  await $.tool.call({ tool: PROGRESS, done: 1, total: 3 })
  now += 29 * 60_000
  expect(await gone()).toBe(false)
  now += 2 * 60_000
  expect(await gone()).toBe(true)
})

test('a new prompt clears the plan, an engine-injected one does not', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? PLAN_ON : undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await $.tool.call({ tool: PROGRESS, done: 2, total: 5 })
  await $.prompt.submit({ text: 'a task finished', wait: false, origin: { kind: 'composer' }, isMeta: true })
  expect(await ui.find({ type: 'Text', text: /^2\/5$/ })).toBeDefined()
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  expect(await ui.find({ type: 'Text', text: /📋/ })).toBeUndefined()
  await ui.unmount()
})

test('the main chat is asked for plan reports only while the plan widget is on', async ($, on) => {
  const stored: { settings?: object } = { settings: PLAN_ON }
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? stored.settings : undefined }))
  on('prompt.compose', () => ({ sections: [] }))
  const sections = async () =>
    (await $.prompt.compose({ model: 'claude-sonnet-5-5', promptModel: 'claude-sonnet-5-5', surfaces: [], tools: [], outputStyle: null, traits: [] })).sections.map(s => s.text)
  expect((await sections()).some(t => t.includes('agent_progress'))).toBe(true)
  stored.settings = { position: 'above', plan: false }
  expect((await sections()).some(t => t.includes('agent_progress'))).toBe(false)
})

test('on a narrow band the count and the whole bar stay, and only the step can be cut', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? PLAN_ON : undefined }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 40 }, surface })
    await $.tool.call({ tool: PROGRESS, done: 3, total: 5, step: 'Reading the code in the long way round' })
    expect(await ui.find({ type: 'Text', text: /^3\/5$/ })).toBeDefined()
    if (surface === 'terminal') {
      expect((await ui.find({ type: 'Text', text: /^▰+$/ }))?.text).toBe('▰'.repeat(7))
      expect((await ui.find({ type: 'Text', text: /^▱+$/ }))?.text).toBe('▱'.repeat(5))
    }
    const step = await ui.find({ type: 'Text', text: /Reading the code/ })
    expect(JSON.stringify(step)).toContain('truncate-end')
    await $.tool.call({ tool: PROGRESS, done: 0, total: 0 })
    await ui.unmount()
  }
})
