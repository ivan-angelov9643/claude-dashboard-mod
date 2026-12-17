import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { mergeList } from '../lib/agents'
import type { AgentRec, Agents } from '../lib/agents'
import { cells } from '../lib/format'
import { CELL_PX, track, trackTerminal, barColor } from './look'

const PANE = {
  plugin: 'usage-dashboard',
  component: 'Pane',
  requestId: 'dashboard-agents',
  props: {
    title: 'Dashboard agents',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const
const NOW = 1_000_000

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

const toRecord = (list: AgentRec[]): Agents => Object.fromEntries(list.map(r => [r.id, r]))

// A running Sonnet with a plan and an Opus child that is done, plus a Haiku with no effort.
const three = (): Agents =>
  toRecord([
    rec({
      id: 's1',
      title: 'Read the code',
      kind: 'background',
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      plan: { done: 1, total: 3, step: 'Reading' },
      tokens: 1234,
      usd: 0.41,
    }),
    rec({
      id: 'o1',
      parentId: 's1',
      title: 'Write the test',
      model: 'claude-opus-5-5',
      effort: 'high',
      tokens: 5000,
      usd: 0.2,
      endedAt: NOW - 1000,
    }),
    rec({ id: 'h1', title: 'Look around', model: 'claude-haiku-4-5', tokens: 80, usd: 0.012 }),
  ])

type Seed = { agents?: Agents; settings?: object; prompts?: object; now?: () => number }

const seed = (on: On, s: Seed) => {
  const held = new Map<string, { value: unknown; version: number }>()
  if (s.agents) held.set('agents', { value: s.agents, version: 1 })
  if (s.prompts) held.set('prompts', { value: s.prompts, version: 1 })
  on('clock.now', () => ({ value: s.now?.() ?? NOW }))
  on('state.get', (_, e) => ({ value: held.get(e.key) ?? { value: undefined, version: 0 } }))
  on('state.set', (_, e) => {
    const version = (held.get(e.key)?.version ?? 0) + 1
    held.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } }
  })
  on('store.get', (_, e) => ({ value: e.key === 'settings' ? s.settings : undefined }))
  return held
}

// The widths, in order, of the children of a row's second line before its effort cell.
const offsetOf = async (ui: { find: (q: { key: string }) => Promise<{ children: unknown[] } | undefined> }, id: string) => {
  const line = await ui.find({ key: `l2-${id}` })
  let x = 0
  for (const c of line?.children ?? []) {
    const child = c as { key?: string; props?: { key?: string; width?: number } }
    if ((child.key ?? child.props?.key) === `effort-${id}`) return x
    x += child.props?.width ?? 0
  }
  return -1
}

test('rows show model, effort and plan, and the effort cells line up', async ($, on) => {
  seed(on, { agents: three() })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Sonnet 5\.5/ })).toBeDefined()
    expect((await ui.find({ key: 'effort-s1' }))?.text).toBe('Med')
    expect((await ui.find({ key: 'effort-o1' }))?.text).toBe('High')
    expect((await ui.find({ key: 'effort-h1' }))?.text).toBe('')
    // The terminal draws ▰▱ glyphs (1 column each) in the state colour and a dim track; the desktop a
    // thin rounded Svg bar: a track and a filled run on it. A 16-cell bar at this width, a third full.
    if (surface === 'terminal') {
      const runs = ((await ui.find({ key: 'bar-s1' }))?.children ?? []) as { props: { color?: string }; children: string[] }[]
      expect(runs.map(r => r.props.color)).toEqual([barColor('running'), trackTerminal()])
      expect(runs.map(r => r.children.join(''))).toEqual(['▰▰▰▰▰', '▱▱▱▱▱▱▱▱▱▱▱'])
    } else {
      const svg = ((await ui.find({ key: 'bar-s1' }))?.children?.[0] as { type: string; props: { source: string } }) ?? undefined
      expect(svg.type).toBe('Svg')
      expect(svg.props.source).toContain(`width="${20 * CELL_PX}"`)
      expect(svg.props.source).toContain(`rx="2"`)
      expect(svg.props.source.match(/<rect /g)).toHaveLength(2)
      expect(svg.props.source).toContain(`width="${7 * CELL_PX}" height="4" rx="2" fill="${barColor('running')}"`)
      expect(svg.props.source).toContain(`fill="${track()}"`)
    }
    expect(await barOn(ui, 's1')).toBe(surface === 'terminal' ? '#####...........' : '#######.............')
    // The next figure never sits on the bar: a real space follows it.
    expect((await ui.find({ key: 'barsep-s1' }))?.props.width).toBe(1)
    expect(await ui.find({ type: 'Text', text: /1\/3/ })).toBeUndefined()
    expect((await ui.find({ key: 'effort-s1' }))?.props.width).toBe(4)

    const x = await offsetOf(ui, 's1')
    expect(x).toBeGreaterThan(0)
    expect(await offsetOf(ui, 'o1')).toBe(x)
    expect(await offsetOf(ui, 'h1')).toBe(x)
    await ui.unmount()
  }
})

// The filled and empty cells of a row's bar, as `###.....`, from either surface's drawing.
const barOn = async (ui: { find: (q: { key: string }) => Promise<{ children: unknown[] } | undefined> }, id: string) => {
  const kids = (await ui.find({ key: `bar-${id}` }))?.children ?? []
  const first = kids[0] as { type?: string; props?: { source?: string } } | undefined
  if (first?.type === 'Svg') {
    const source = first.props?.source ?? ''
    const total = Number(/<svg [^>]*width="(\d+)"/.exec(source)?.[1]) / CELL_PX
    const on = Array.from({ length: total }, () => '.')
    for (const m of source.matchAll(/<rect x="(\d+)" y="\d+" width="(\d+)" height="4" rx="2" fill="([^"]+)"/g)) {
      if (m[3] === track()) continue
      for (let i = Number(m[1]) / CELL_PX; i < (Number(m[1]) + Number(m[2])) / CELL_PX; i++) on[i] = '#'
    }
    return on.join('')
  }
  return kids
    .map(c => {
      const run = c as { children: string[] }
      return run.children.join('').replace(/▰/g, '#').replace(/▱/g, '.')
    })
    .join('')
}

test('a squeezed row cuts the effort, then the model, one cell at a time, each ending in an ellipsis', async ($, on) => {
  seed(on, { agents: three() })
  const at = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: bodyColumns + 2 } })
    return {
      ui,
      model: (await ui.find({ key: 'model-s1' }))?.text,
      effort: (await ui.find({ key: 'effort-s1' }))?.text,
      effortHigh: (await ui.find({ key: 'effort-o1' }))?.text,
    }
  }
  const cut2 = await at(35)
  expect(cut2).toMatchObject({ model: 'Sonnet 5.5', effort: 'M…', effortHigh: 'H…' })
  await cut2.ui.unmount()
  const cut1 = await at(34)
  expect(cut1).toMatchObject({ model: 'Sonnet 5.5', effort: '…', effortHigh: '…' })
  await cut1.ui.unmount()
  const gone = await at(33)
  expect(gone).toMatchObject({ model: 'Sonnet 5.5', effort: undefined })
  await gone.ui.unmount()
  const model = await at(26)
  expect(model).toMatchObject({ model: 'Son…', effort: undefined })
  await model.ui.unmount()
})

test('at 30 columns nothing is gone: tokens, cost and a shorter bar stay', async ($, on) => {
  seed(on, { agents: three() })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns: 27 } })
    expect((await ui.find({ key: 'tokens-s1' }))?.text).toBe('1.2k')
    expect((await ui.find({ key: 'cost-s1' }))?.text).toBe('$0.41')
    expect((await ui.find({ key: 'model-s1' }))?.text).toBe('Son…')
    // Squeezed to 5 cells, the plan's 1 of 3 is still a third.
    expect(await barOn(ui, 's1')).toBe('##...')
    await ui.unmount()
  }
})

// One agent whose title, model, tag and prompt are all too long for a narrow pane.
const TITLE = 'Refactor the whole authentication module and add retries to every network call'
const MODEL = 'my-company-experimental-model-v2-preview'
const longOne = (): Agents =>
  toRecord([
    rec({ id: 'L1', title: TITLE, kind: 'background', promptIndex: 1, model: MODEL, effort: 'high', tokens: 16000, usd: 1.5, answer: TITLE }),
  ])
const LONG_PROMPT = 'make the 1000k be displayed properly in the dashboard and the band as well please'
const longPrompts = { '1': { text: LONG_PROMPT, at: 1 } }

const at = (bodyColumns: number) => ({ ...PANE.props, bodyColumns })

test('at 60 columns the title, tag, model and prompt are cut with an ellipsis; at 120 they are whole', async ($, on) => {
  seed(on, { agents: longOne(), prompts: longPrompts })
  for (const surface of SURFACES) {
    const narrow = await $.ui.mount({ ...PANE, surface, props: at(60) })
    const title = (await narrow.find({ type: 'Text', text: /^Refactor/ }))?.text ?? ''
    expect(title.endsWith('…')).toBe(true)
    // 56 cells in the card, less the icon, the time, the stop square and the 'b…' tag.
    expect(cells(title)).toBeLessThanOrEqual(41)
    expect(TITLE.startsWith(title.slice(0, -1))).toBe(true)
    expect((await narrow.find({ type: 'Text', text: /^background$/ }))?.text).toBe('background')
    const model = (await narrow.find({ key: 'model-L1' }))?.text ?? ''
    expect(model.endsWith('…')).toBe(true)
    expect(MODEL.startsWith(model.slice(0, -1))).toBe(true)
    const prompt = (await narrow.find({ type: 'Text', text: /^💬 make/ }))?.text ?? ''
    expect(prompt.endsWith('…')).toBe(true)
    // The prompt, a space and the group's "1▶ $1.50" fit the 60 columns.
    expect(cells(prompt)).toBeLessThanOrEqual(60 - cells('1▶ $1.50') - 1)
    // The tokens and cost are still there.
    expect((await narrow.find({ key: 'tokens-L1' }))?.text).toBe('16k')
    expect((await narrow.find({ key: 'cost-L1' }))?.text).toBe('$1.50')
    await narrow.unmount()

    const wide = await $.ui.mount({ ...PANE, surface, props: at(120) })
    expect((await wide.find({ type: 'Text', text: /^Refactor/ }))?.text).toBe(TITLE)
    expect((await wide.find({ type: 'Text', text: 'background' }))?.text).toBe('background')
    expect((await wide.find({ key: 'model-L1' }))?.text).toBe(MODEL)
    expect((await wide.find({ type: 'Text', text: /^💬 make/ }))?.text).toBe(`💬 ${LONG_PROMPT}`)
    await wide.unmount()
  }
})

test('the second line never asks for more cells than the card has, so the bar and the tokens never overlap', async ($, on) => {
  seed(on, { agents: longOne() })
  for (const surface of SURFACES) {
    for (const bodyColumns of [24, 30, 40, 60, 80, 120]) {
      const ui = await $.ui.mount({ ...PANE, surface, props: at(bodyColumns) })
      const line = await ui.find({ key: 'l2-L1' })
      const kids = (line?.children ?? []) as { key?: string; props?: { key?: string; width?: number; minWidth?: number; flexShrink?: number } }[]
      const keys = kids.map(c => c.key ?? c.props?.key ?? '')
      // The bar and the token figure are separate siblings with a spacer between them.
      expect(keys.indexOf('tokens-L1')).toBeGreaterThan(keys.indexOf('bar-L1') + 1)
      expect(keys).toContain('barsep-L1')
      let used = 0
      for (const c of kids) used += (c.props?.width ?? 0) + (c.props?.minWidth ?? 0)
      // The room is the card's columns inside its border and padding; only a pane narrower than every
      // part's smallest size (about 13 cells) may need more.
      expect(used).toBeLessThanOrEqual(Math.max(bodyColumns - 3, 13))
      // Every fixed part refuses to shrink under the others.
      for (const key of ['bar-L1', 'tokens-L1', 'cost-L1']) {
        expect(kids.find(c => (c.key ?? c.props?.key) === key)?.props?.flexShrink).toBe(0)
      }
      await ui.unmount()
    }
  }
})

test('a detail line is cut to the card with an ellipsis, and the stop button is a dim square at any width', async ($, on) => {
  seed(on, { agents: longOne() })
  for (const surface of SURFACES) {
    const narrow = await $.ui.mount({ ...PANE, surface, props: at(60) })
    expect((await narrow.find({ key: 'stop-L1' }))?.text).toBe('■')
    await narrow.press({ key: 'row-L1' })
    const task = (await narrow.find({ type: 'Text', text: /^task: / }))?.text ?? ''
    expect(task.endsWith('…')).toBe(true)
    expect(cells(task)).toBeLessThanOrEqual(60 - 3 - 3)
    // What a row has opened is kept across mounts; close it again.
    await narrow.press({ key: 'row-L1' })
    await narrow.unmount()

    const wide = await $.ui.mount({ ...PANE, surface, props: at(120) })
    expect((await wide.find({ key: 'stop-L1' }))?.text).toBe('■')
    await wide.press({ key: 'row-L1' })
    expect((await wide.find({ type: 'Text', text: /^task: / }))?.text).toBe(`task: ${TITLE}`)
    await wide.press({ key: 'row-L1' })
    await wide.unmount()
  }
})

test('on the desktop FILTER and SORT are two rows at any width, the same structure as the terminal', async ($, on) => {
  seed(on, { agents: three() })
  for (const columns of [60, 120]) {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: at(columns) })
    expect(await ui.find({ key: 'filter' })).toBeDefined()
    expect(await ui.find({ key: 'sort' })).toBeDefined()
    await ui.unmount()
  }
})

test('a filter that matches nothing shows the empty line', async ($, on) => {
  seed(on, { agents: three(), settings: { filter: 'failed' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /No agents yet\./ }))?.text).toBe('No agents yet.')
  await ui.unmount()
})

test('no agents at all shows the empty line and throws nothing', async ($, on) => {
  seed(on, {})
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /No agents yet\./ })).toBeDefined()
  await ui.unmount()
})

test('the pane has no title line: each prompt carries its non-zero counts and cost', async ($, on) => {
  seed(on, { agents: three() })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^🤖 Agents/ })).toBeUndefined()
  await ui.unmount()
})

test('ask to stop sends the message to the agent and marks it', async ($, on) => {
  seed(on, { agents: three() })
  const sent: { to: string; text: string }[] = []
  on('session.send', (_, e) => {
    sent.push({ to: e.to, text: e.text })
    return { isDelivered: true }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // Only the running background agent has the action.
  expect(await ui.find({ key: 'stop-h1' })).toBeUndefined()
  expect(await ui.find({ key: 'stop-o1' })).toBeUndefined()
  expect((await ui.find({ key: 'stop-s1' }))?.text).toBe('■')

  await ui.press({ key: 'stop-s1' })
  expect(sent).toHaveLength(1)
  expect(sent[0]?.to).toMatch(/s1/)
  expect(sent[0]?.text).toBe('Please stop now and report what you have so far.')
  expect(await ui.find({ key: 'stop-s1' })).toBeUndefined()
  await ui.unmount()
})

test('the stop request survives the next list merge', async ($, on) => {
  const held = seed(on, { agents: three() })
  on('session.send', () => ({ isDelivered: true }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'stop-s1' })
  expect(await ui.find({ key: 'stop-s1' })).toBeUndefined()

  const list = [{ id: 's1', status: 'running', description: 'Read the code', type: 'general-purpose', kind: 'local_agent', label: 'x', startTime: 400_000 }]
  const cur = held.get('agents')
  held.set('agents', { value: mergeList(cur?.value as Agents, list as never, NOW), version: (cur?.version ?? 0) + 1 })
  await ui.redraw()
  expect(await ui.find({ key: 'stop-s1' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'asked' })).toBeDefined()
  await ui.unmount()
})

test('a click on a row shows its details', async ($, on) => {
  const a = three()
  a.s1 = { ...(a.s1 as AgentRec), needs: 'Bash needs permission', lastTool: { name: 'Bash', summary: 'ls -la' } }
  seed(on, { agents: a })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /task: / })).toBeUndefined()

  await ui.press({ key: 'row-s1' })
  expect(await ui.find({ type: 'Text', text: 'task: Read the code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'needs: Bash needs permission' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'step: Reading' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'tool: Bash: ls -la' })).toBeDefined()

  await ui.press({ key: 'row-s1' })
  expect(await ui.find({ type: 'Text', text: /task: / })).toBeUndefined()
  await ui.unmount()
})

test('the sort is a row of options on both surfaces and saves the picked one', async ($, on) => {
  seed(on, { agents: three() })
  const saved: { key: string; value: unknown }[] = []
  on('store.set', (_, e) => {
    saved.push({ key: e.key, value: e.value })
    return { value: undefined }
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ key: 'sort-tokens' }))?.type).toBe('Button')
    await ui.press({ key: 'sort-tokens' })
    expect(saved.at(-1)).toMatchObject({ key: 'settings', value: { sort: 'tokens' } })
    await ui.unmount()
  }
})

test('the filter and sort buttons save to the settings', async ($, on) => {
  seed(on, { agents: three() })
  const saved: { key: string; value: unknown }[] = []
  on('store.set', (_, e) => {
    saved.push({ key: e.key, value: e.value })
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'filter-failed' })
  expect(saved.at(-1)).toMatchObject({ key: 'settings', value: { filter: 'failed' } })
  await ui.press({ key: 'sort-cost' })
  expect(saved.at(-1)).toMatchObject({ key: 'settings', value: { sort: 'cost' } })
  await ui.unmount()
})

test('/dash-agents opens the pane', async ($, on) => {
  const opened: unknown[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  const r = await $.command.run({ command: 'dash-agents', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ id: 'dashboard-agents' })
  expect(r.text).toBeDefined()
})

test('the running sweep moves one cell per second', async ($, on) => {
  let now = NOW
  seed(on, { agents: toRecord([rec({ id: 'r1', title: 'Going' })]), now: () => now })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await barOn(ui, 'r1')).toBe('........###.....')
  now = NOW + 1000
  await ui.redraw()
  expect(await barOn(ui, 'r1')).toBe('.........###....')
  await ui.unmount()
})

const MIN = 60_000

// The prompt numbers of the group headers, top to bottom.
const headerOrder = async (ui: { findAll: (q: { type: string; text: RegExp }) => Promise<{ text?: string }[]> }) =>
  (await ui.findAll({ type: 'Text', text: /^💬/ })).map(t => t.text)

test('five agents of one prompt stay while the next prompt runs, under their own headers', async ($, on) => {
  const a = toRecord([
    ...['d1', 'd2', 'd3'].map(id => rec({ id, promptIndex: 1, endedAt: NOW - 10 * MIN })),
    rec({ id: 'r1', promptIndex: 1 }),
    rec({ id: 'r2', promptIndex: 1 }),
    rec({ id: 'r3', promptIndex: 2 }),
  ])
  seed(on, { agents: a, prompts: { '1': { text: 'first ask', at: 1 }, '2': { text: 'second ask', at: 2 } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const id of ['d1', 'd2', 'd3', 'r1', 'r2', 'r3']) expect(await ui.find({ key: `row-${id}` })).toBeDefined()
  expect(await ui.find({ key: 'fold' })).toBeUndefined()
  expect(await ui.find({ key: 'group-2' })).toBeDefined()
  expect(await ui.find({ key: 'group-1' })).toBeDefined()
  expect((await headerOrder(ui)).map(t => t?.slice(0, 13))).toEqual(['💬 second ask', '💬 first ask'])
  await ui.unmount()
})

test('a header shows the stored prompt, or its number when none was stored', async ($, on) => {
  const a = toRecord([
    rec({ id: 'x', promptIndex: 3, usd: 0.5 }),
    rec({ id: 'y', promptIndex: 7 }),
    rec({ id: 'z', promptIndex: 0 }),
  ])
  seed(on, { agents: a, prompts: { '3': { text: 'build it', at: 1 } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '💬 build it' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '💬 prompt 7' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '💬 earlier agents' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '1▶ ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '$0.50' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '0✓ ' })).toBeUndefined()
  await ui.unmount()
})

test('every prompt group is drawn, old ones too, and a click on its line collapses and expands it', async ($, on) => {
  const a = toRecord([
    rec({ id: 'n1', promptIndex: 3, endedAt: NOW - 4 * MIN }),
    rec({ id: 'd1', promptIndex: 1, endedAt: NOW - 6 * MIN, usd: 0.3 }),
    rec({ id: 'd2', promptIndex: 1, endedAt: NOW - 6 * MIN, usd: 0.1 }),
  ])
  seed(on, { agents: a })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'row-n1' })).toBeDefined()
  expect(await ui.find({ key: 'row-d1' })).toBeDefined()
  expect(await ui.find({ key: 'fold' })).toBeUndefined()

  await ui.press({ key: 'group-1' })
  expect(await ui.find({ key: 'row-d1' })).toBeUndefined()
  // The line stays, with its counts.
  expect(await ui.find({ key: 'group-1' })).toBeDefined()
  expect(await ui.find({ key: 'row-n1' })).toBeDefined()

  await ui.press({ key: 'group-1' })
  expect(await ui.find({ key: 'row-d1' })).toBeDefined()
  await ui.unmount()
})

test('the Finished filter shows the finished rows of an old group', async ($, on) => {
  const a = toRecord([
    rec({ id: 'd1', promptIndex: 1, endedAt: NOW - 10 * MIN }),
    rec({ id: 'f1', promptIndex: 1, endedAt: NOW - 10 * MIN, failed: true }),
  ])
  seed(on, { agents: a, settings: { filter: 'finished' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'row-d1' })).toBeDefined()
  expect(await ui.find({ key: 'row-f1' })).toBeUndefined()
  expect(await ui.find({ key: 'group-1' })).toBeDefined()
  expect(await ui.find({ key: 'fold' })).toBeUndefined()
  await ui.unmount()
})
