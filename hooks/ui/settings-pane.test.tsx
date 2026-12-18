import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine, Mounted } from 'claude-code/testing'

import { PRESETS } from '../lib/settings'
import { trackTerminal, barColor } from './look'

const PANE = {
  plugin: 'dashboard',
  component: 'Pane',
  requestId: 'dashboard-settings',
  props: {
    title: 'Dashboard settings',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const
const TOOL = 'mcp__dashboard__agent_progress'

// The store is kept in memory; `saved()` reads back the settings the plugin wrote.
const store = (on: On, entries: Record<string, unknown> = {}) => {
  on('store.get', (_, e) => ({ value: entries[e.key] }))
  on('store.set', (_, e) => {
    entries[e.key] = e.value
    return { value: undefined }
  })
  return { entries, saved: () => entries.settings as Record<string, unknown> }
}

// The band tab draws live widgets, which read the clock.
const paneStore = (on: On, entries: Record<string, unknown> = {}) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  return store(on, entries)
}

// A chip is a Client region on the terminal and the desktop: a click on it picks it, the keys act on it.
const click = async (ui: Mounted<any, 'Pane'>, id: string, prefix = 'w') => {
  await ui.pointer({ type: 'down', x: 1, y: 0, button: 'left', in: `${prefix}-${id}` })
  await ui.pointer({ type: 'up', x: 1, y: 0, button: 'left', in: `${prefix}-${id}` })
}

// An option is a Client region where the surface has them (a click presses it), else a Button.
const opt = async (ui: Mounted<any, 'Pane'>, key: string) =>
  (await ui.find({ key: `o-${key}` })) ? click(ui, key, 'o') : ui.press({ key })

const textsOf = async (ui: Mounted<any, 'Pane'>) =>
  ((await ui.findAll({ type: 'Text' })) as { text: string }[]).map(t => t.text).join('')

const previewOf = async (ui: Mounted<any, 'Pane'>) => {
  const texts = await textsOf(ui)
  // The preview ends where the line under Save starts.
  return texts.slice(texts.indexOf('Preview')).split(/●|No unsaved|\[ Save \]/)[0]
}

// The chips of the board, in the order the pane draws them; the plan bar's own frame is apart.
const chipOrder = async (ui: Mounted<any, 'Pane'>) =>
  ((await ui.findAll({ type: 'Client' })) as { key?: string; props?: { key?: string } }[])
    .map(c => c.key ?? c.props?.key)
    .filter((k): k is string => k?.startsWith('w-') === true && k !== 'w-plan')

test('a preset chip changes the draft; Save writes it', async ($, on) => {
  const { saved, entries } = paneStore(on)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await textsOf(ui)).not.toMatch(/Cache timer: /)
    await opt(ui, 'preset-compact')
    expect(entries.settings).toBeUndefined()
    await ui.press({ key: 'save' })
    expect(saved()).toMatchObject({ preset: 'compact' })
    await ui.unmount()
    delete entries.settings
  }
})

// The widgets of a saved layout, in its lines, as ids and as on (1) and off (0).
type Slots = { id: string; on: boolean }[][]
const PRESET_FULL = PRESETS.full
const slotIds = (l: unknown) => (l as Slots).map(row => row.map(slot => slot.id))
const slotFlags = (l: unknown) => (l as Slots).map(row => row.map(slot => (slot.on ? 1 : 0)))

test('space on a picked chip turns it off in place; the store changes only on Save', async ($, on) => {
  const { saved, entries } = paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const before = await chipOrder(ui)
    await click(ui, 'cachePrice')
    await ui.key({ key: ' ', in: 'w-cachePrice' })
    // Nothing is stored yet; the chip keeps its place, struck through.
    expect(entries.settings).toEqual({ preset: 'full' })
    expect(await chipOrder(ui)).toEqual(before)
    expect((await chipOf(ui, 'cachePrice'))?.props.strikethrough).toBe(true)
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeDefined()
    // The preview is the draft: no cache price in it.
    expect(await previewOf(ui)).not.toMatch(/\$0\.52/)
    await ui.key({ key: 's', in: 'w-cachePrice' })
    const value = saved() as { preset: string; custom: Slots }
    expect(value.preset).toBe('custom')
    expect(slotIds(value.custom)[0]).toEqual(['cacheTimer', 'cachePrice', 'ctx', 'model'])
    expect(slotFlags(value.custom)[0]).toEqual([1, 0, 1, 1])
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
    await ui.unmount()
    entries.settings = { preset: 'full' }
  }
})

test('the arrows move a picked widget in the draft, swapping places; the store is written on Save', async ($, on) => {
  const { saved, entries } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // The keys do it: no move buttons on a surface with chip regions.
  expect(await ui.find({ key: 'mv-right' })).toBeUndefined()
  await click(ui, 'cacheTimer')
  await ui.key({ key: 'right', in: 'w-cacheTimer' })
  await ui.key({ key: 'down', in: 'w-cacheTimer' })
  expect(entries.settings).toEqual({ preset: 'full' })
  await ui.press({ key: 'save' })
  const { custom } = saved() as { custom: Slots }
  expect(slotIds(custom)).toEqual([
    ['cachePrice', 'ctx', 'model'],
    ['agents', 'cacheTimer', 'hint', 'weekly', 'dayCost'],
    ['lastPrompt', 'project'],
  ])
  // The switches travel with their widgets.
  expect(slotFlags(custom)).toEqual([[1, 1, 1], [1, 1, 0, 0, 1], [1, 1]])
  await ui.unmount()
})

test('a move redraws the pane in the new order, and the preview shows the draft', async ($, on) => {
  const { entries } = paneStore(on)
  on('session.root', () => ({ value: '/work/demo' }))
  for (const surface of SURFACES) {
    // An older list of ids: each on, the rest added off.
    entries.settings = { preset: 'custom', custom: [['cacheTimer', 'project']] }
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await previewOf(ui)).toMatch(/Preview.*cold.*·.*📁 demo/)
    await click(ui, 'cacheTimer')
    await ui.key({ key: 'right', in: 'w-cacheTimer' })
    expect((await chipOrder(ui)).slice(0, 2)).toEqual(['w-project', 'w-cacheTimer'])
    expect(await previewOf(ui)).toMatch(/Preview.*📁 demo.*·.*cold/)
    // The saved settings, and with them the live band, are as they were.
    expect(entries.settings).toEqual({ preset: 'custom', custom: [['cacheTimer', 'project']] })
    await ui.press({ key: 'cancel' })
    await ui.unmount()
  }
})

test('Cancel throws the draft away', async ($, on) => {
  const { entries } = paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await click(ui, 'ctx')
    await ui.key({ key: ' ', in: 'w-ctx' })
    await ui.press({ key: 'tab-behavior' })
    await opt(ui, 'ding')
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeDefined()
    await ui.press({ key: 'cancel' })
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
    expect(entries.settings).toEqual({ preset: 'full' })
    await ui.press({ key: 'tab-band' })
    expect((await chipOf(ui, 'ctx'))?.props.strikethrough).toBe(false)
    await ui.unmount()
  }
})

test('a focused chip answers the arrows, space, S and C, and no letter moves it', async ($, on) => {
  const { saved } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await click(ui, 'cacheTimer')
  for (const key of ['h', 'j', 'k', 'l', 'x', 'p', 'n']) await ui.key({ key, in: 'w-cacheTimer' })
  expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
  await ui.key({ key: 'right', in: 'w-cacheTimer' })
  await ui.key({ key: 'space', in: 'w-ctx' })
  expect((await chipOrder(ui)).slice(0, 3)).toEqual(['w-cachePrice', 'w-cacheTimer', 'w-ctx'])
  // C throws the two edits away; the arrows and S do them again, and write them.
  await ui.key({ key: 'c', in: 'w-cacheTimer' })
  expect((await chipOrder(ui)).slice(0, 2)).toEqual(['w-cacheTimer', 'w-cachePrice'])
  await ui.key({ key: 'left', in: 'w-cacheTimer' })
  await ui.key({ key: 'right', in: 'w-cacheTimer' })
  await ui.key({ key: 's', in: 'w-cacheTimer' })
  expect(slotIds((saved() as { custom: Slots }).custom)[0]).toEqual(['cachePrice', 'cacheTimer', 'ctx', 'model'])
  await ui.unmount()
})

test('a save keeps the filter and the sort the agents pane set meanwhile', async ($, on) => {
  const { saved, entries } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await opt(ui, 'preset-minimal')
  entries.settings = { preset: 'full', filter: 'failed', sort: 'cost' }
  await ui.press({ key: 'save' })
  expect(saved()).toMatchObject({ preset: 'minimal', filter: 'failed', sort: 'cost' })
  await ui.unmount()
})

test('up on the first line leaves the widget where it is; down moves it to the line below, swapping nothing', async ($, on) => {
  const { saved } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await click(ui, 'cacheTimer')
  await ui.key({ key: 'up', in: 'w-cacheTimer' })
  expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
  await ui.key({ key: 'down', in: 'w-cacheTimer' })
  await ui.press({ key: 'save' })
  const { custom } = saved() as { custom: Slots }
  expect(slotIds(custom)[0]).toEqual(['cachePrice', 'ctx', 'model'])
  expect(slotIds(custom)[1]).toEqual(['cacheTimer', 'agents', 'hint', 'weekly', 'dayCost'])
  expect(slotFlags(custom)[1]).toEqual([1, 1, 0, 0, 1])
  await ui.unmount()
})

test('a saved custom layout stays the selection, and picking Custom again brings it back, not the preset shown', async ($, on) => {
  const { saved } = paneStore(on, { settings: { preset: 'full' } })
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await click(ui, 'cacheTimer')
  await ui.key({ key: 'right', in: 'w-cacheTimer' })
  await ui.press({ key: 'save' })
  const first = saved() as { preset: string; custom: Slots }
  expect(first.preset).toBe('custom')
  await ui.unmount()

  // A later session: still on Custom. Another preset, then Custom, then Save keeps the same layout.
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await opt(ui, 'preset-compact')
  await opt(ui, 'preset-custom')
  await ui.press({ key: 'save' })
  const second = saved() as { preset: string; custom: Slots }
  expect(second.preset).toBe('custom')
  expect(slotIds(second.custom)).toEqual(slotIds(first.custom))
  expect(slotFlags(second.custom)).toEqual(slotFlags(first.custom))
  expect(slotIds(second.custom)[0]?.slice(0, 2)).toEqual(['cachePrice', 'cacheTimer'])
  await ui.unmount()
})

test('a preset only changes the on and off of the widgets, which stay struck through where they are', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const order = await chipOrder(ui)
    expect(order).toHaveLength(10)
    expect((await chipOf(ui, 'project'))?.props.strikethrough).toBe(false)
    await opt(ui, 'preset-compact')
    expect(await chipOrder(ui)).toEqual(order)
    expect((await chipOf(ui, 'project'))?.props.strikethrough).toBe(true)
    expect((await chipOf(ui, 'cachePrice'))?.props.strikethrough).toBe(false)
    await opt(ui, 'preset-minimal')
    expect(await chipOrder(ui)).toHaveLength(10)
    expect((await chipOf(ui, 'cachePrice'))?.props.strikethrough).toBe(true)
    expect((await chipOf(ui, 'agents'))?.props.strikethrough).toBe(false)
    await ui.press({ key: 'cancel' })
    await ui.unmount()
  }
})

test('the band tab is one box for every line, split by rules, with a title over each chip', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const texts = await textsOf(ui)
    // No line captions, no OFF box.
    expect(texts).not.toMatch(/LINE \d|OFF/)
    expect(await ui.findAll({ key: 'board' })).toHaveLength(1)
    expect(await ui.find({ key: 'rule-1' })).toBeDefined()
    expect(await ui.find({ key: 'rule-2' })).toBeDefined()
    expect(await ui.find({ key: 'rule-3' })).toBeUndefined()
    expect(await ui.findAll({ key: 'w-weekly' })).toHaveLength(1)
    const TITLES = {
      cacheTimer: 'CACHE TIMER', cachePrice: 'CACHE PRICE', ctx: 'CONTEXT', model: 'MODEL', agents: 'AGENTS',
      lastPrompt: 'LAST PROMPT', project: 'PROJECT', hint: 'SESSION COST', weekly: 'WEEKLY', dayCost: 'DAY COST',
    }
    for (const [id, title] of Object.entries(TITLES)) {
      let found = false
      for (let i = 0; i < 50 && !found; i++) {
        const t = (await ui.findAll({ type: 'Text', in: `w-${id}` }).catch(() => [])) as { text: string }[]
        found = t.some(x => x.text === title)
      }
      expect(found).toBe(true)
    }
    await ui.unmount()
  }
})

test('a chip is one element: the title and the figures in one box, one width, so they sit in a grid', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const boxOf = async (id: string) => {
      for (let i = 0; i < 50; i++) {
        const boxes = (await ui.findAll({ type: 'Box', in: `w-${id}` }).catch(() => [])) as {
          props: { width?: number; backgroundColor?: string }
          children: { children?: unknown[]; props?: { strikethrough?: boolean } }[]
        }[]
        if (boxes.length > 0) return boxes[0]!
      }
      return undefined
    }
    for (const [id, title] of [['ctx', 'CONTEXT'], ['model', 'MODEL'], ['cacheTimer', 'CACHE TIMER']] as const) {
      const before = await boxOf(id)
      // The title and the figures are the two children of that one box.
      expect(before?.children).toHaveLength(2)
      expect((before?.children[0]?.children ?? []).join('')).toBe(title)
      expect(before?.children[1]?.props?.strikethrough).toBe(false)
      const width = before?.props.width ?? 0
      const body = ((await chipOf(ui, id))?.text ?? '')
      expect(width).toBeGreaterThanOrEqual(Math.max(title.length + 2, body.length) + 2 - 2)
      await click(ui, id)
      const after = await boxOf(id)
      expect(after?.props.width).toBe(width)
      expect(after?.props.backgroundColor).toBe('#3a3a3a')
    }
    await ui.press({ key: 'cancel' })
    await ui.unmount()
  }
})

test('the terminal draws tabs as a bar, choices as radio rows and the actions as buttons', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })) as { text: string; props: Record<string, unknown> }[]
  const at = (t: string) => texts.find(x => x.text === t)?.props
  expect(at(' Band ')).toMatchObject({ backgroundColor: '#22d3ee', bold: true })
  expect(at(' Agents ')).toMatchObject({ dimColor: true })
  expect(await ui.find({ key: 'tabs-rule' })).toBeDefined()
  // The selected option is accent and bold, the others plain: dim is for the captions.
  const optionOf = async (k: string) => (await ui.find({ key: `o-${k}` })) as { props: { props?: { isOn: boolean } } } | undefined
  // The selected option is accent and bold, the others plain; each is a region that takes S and C.
  expect((await optionOf('preset-full'))?.props.props).toMatchObject({ label: 'Full', isOn: true, color: '#22d3ee' })
  expect((await optionOf('preset-compact'))?.props.props).toMatchObject({ isOn: false })
  expect((await optionOf('position-below'))?.props.props).toMatchObject({ label: 'Under the prompt', isOn: true })
  expect(at('PRESET')).toMatchObject({ dimColor: true })
  expect(at('POSITION')).toMatchObject({ dimColor: true })
  expect(await ui.find({ key: 'save' })).toBeDefined()
  expect(await ui.find({ key: 'cancel' })).toBeDefined()
  // No description while no chip is picked.
  expect(texts.some(x => x.text.startsWith('Click or'))).toBe(false)
  await click(ui, 'ctx')
  const desc = ((await ui.findAll({ type: 'Text' })) as { text: string }[]).filter(x => x.text.startsWith('Context: '))
  // The name and the sentence are one Text, which wraps as a whole.
  expect(desc.some(x => x.text.length > 40)).toBe(true)
  await ui.press({ key: 'cancel' })
  await ui.unmount()
})

test('the picked chip has a grey ground and a marker; the others have neither', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const groundOf = async (id: string) => {
      for (let i = 0; i < 50; i++) {
        const boxes = (await ui.findAll({ type: 'Box', in: `w-${id}` }).catch(() => [])) as { props: { backgroundColor?: string } }[]
        if (boxes.length > 0) return boxes[0]!.props.backgroundColor
      }
      return 'none'
    }
    await click(ui, 'ctx')
    expect(await groundOf('ctx')).toBe('#3a3a3a')
    expect(await groundOf('model')).toBeUndefined()
    const titles = (await ui.findAll({ type: 'Text', in: 'w-ctx' })) as { text: string }[]
    expect(titles.map(t => t.text)).toContain('▸ CONTEXT')
    await ui.unmount()
  }
})

test('the key legend draws the keys as caps, and a line says what the picked chip shows', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const caps = ((await ui.findAll({ type: 'Text' })) as { text: string; props: { backgroundColor?: string } }[])
      .filter(t => t.props.backgroundColor === '#3a3a3a')
      .map(t => t.text.trim())
    expect(caps).toEqual(['← →', '↑ ↓', 'Space', 'S', 'C'])
    const texts = await textsOf(ui)
    for (const what of ['Move', 'Line', 'On/off', 'Save', 'Cancel']) expect(texts).toContain(what)
    for (const [id, name] of [
      ['cacheTimer', 'Cache timer'], ['cachePrice', 'Cache price'], ['ctx', 'Context'], ['model', 'Model'],
      ['agents', 'Agents'], ['lastPrompt', 'Last prompt'], ['project', 'Project'], ['hint', 'Session cost'], ['weekly', 'Weekly'], ['dayCost', 'Day cost'],
    ] as const) {
      await click(ui, id)
      const line = (await textsOf(ui)).match(new RegExp(`${name}:(.*?)Preview`))
      expect(line?.[1]?.trim().length ?? 0).toBeGreaterThan(30)
    }
    await ui.press({ key: 'cancel' })
    await ui.unmount()
  }
})

test('the preview is drawn in the band\'s own box, under a bold Preview', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Preview' })).toMatchObject({ props: { bold: true } })
    const box = (await ui.find({ key: 'preview' })) as { children: { props: Record<string, unknown> }[] } | undefined
    const frame = box?.children.find(c => c.props.borderStyle !== undefined)?.props
    expect(frame).toMatchObject(
      surface === 'desktop'
        ? { borderStyle: 'round', borderColor: '#22d3ee55', backgroundColor: '#0f172acc', mono: true }
        : { borderStyle: 'round', borderColor: '#22d3ee' },
    )
    await ui.unmount()
  }
})

type Body = { text: string; props: { strikethrough?: boolean; dimColor?: boolean } }

// A chip is a Client region: its text is read inside it, once the region has drawn.
const bodyIn = async (ui: Mounted<any, 'Pane'>, region: string): Promise<Body | undefined> => {
  for (let i = 0; i < 50; i++) {
    const texts = (await ui.findAll({ type: 'Text', in: region }).catch(() => [])) as Body[]
    // A bar on the desktop is runs of spaces on a colour.
    const body = texts.find(t => t.props.strikethrough !== undefined && (t.text.trim() !== '' || region.endsWith('progress')))
    if (body) return body
  }
  return undefined
}
const chipOf = (ui: Mounted<any, 'Pane'>, id: string) => bodyIn(ui, `w-${id}`)
const fieldOf = (ui: Mounted<any, 'Pane'>, id: string) => bodyIn(ui, `f-${id}`)

test('every chip draws its widget as Text, on both surfaces, off ones included', async ($, on) => {
  paneStore(on, { settings: { preset: 'custom', custom: [['cacheTimer', 'cachePrice', 'ctx', 'model'], ['agents']] } })
  on('session.root', () => ({ value: '/work/demo' }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const [id] of [['cacheTimer'], ['cachePrice'], ['ctx'], ['model'], ['agents'], ['lastPrompt'], ['project'], ['hint'], ['weekly'], ['dayCost']] as const) {
      const body = await chipOf(ui, id)
      expect(body?.text.trim().length ?? 0).toBeGreaterThan(0)
    }
    expect((await chipOf(ui, 'cacheTimer'))?.text).toMatch(/🧊 cold/)
    expect((await chipOf(ui, 'project'))?.text).toBe('📁 demo')
    await ui.unmount()
  }
})

test('an OFF widget is drawn as the band draws it, struck through and dim; one with nothing to show, as a sample', async ($, on) => {
  paneStore(on, { settings: { preset: 'custom', custom: [['cacheTimer']] } })
  on('session.root', () => ({ value: '/work/demo' }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // The real project name, not the label "Project".
    const project = await chipOf(ui, 'project')
    expect(project).toMatchObject({ text: '📁 demo', props: { strikethrough: true, dimColor: true } })
    // No agents: the band's dim zero counts. Nothing for the weekly limit yet: a sample of it.
    expect((await chipOf(ui, 'agents'))?.props.strikethrough).toBe(true)
    expect((await chipOf(ui, 'agents'))?.text).toMatch(/^🤖 0▶ 0! 0✓ 0✗$/)
    expect((await chipOf(ui, 'weekly'))).toMatchObject({ props: { strikethrough: true } })
    expect((await chipOf(ui, 'weekly'))?.text).toMatch(/^📅 Fri 16:00 42% /)
    expect((await chipOf(ui, 'dayCost'))?.text).toMatch(/^💰 \$18\.40\/\$25 /)
    // The widget that is on is not struck through.
    expect((await chipOf(ui, 'cacheTimer'))?.props.strikethrough).toBe(false)
    await ui.unmount()
  }
})

test('the agents chip and the preview show the widget with no agents in state; with some, their counts', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const sample = /🤖 0▶ 0! 0✓ 0✗/
    // On, in the draft: not struck through.
    const chip = await chipOf(ui, 'agents')
    expect(chip?.text).toMatch(sample)
    expect(chip?.props.strikethrough).toBe(false)
    expect(await previewOf(ui)).toMatch(sample)
    await ui.unmount()
  }
})

test('with agents running the chip and the preview show their counts', async ($, on) => {
  const held = new Map<string, { value: unknown; version: number }>()
  const agent = (id: string, status: string) => ({
    id, title: id, type: 'general-purpose', kind: 'subagent', promptIndex: 0, startedAt: 900_000, lastStepAt: 999_000,
    status, steps: 0, tokens: 1000, usd: 0.1,
  })
  held.set('agents', { value: { a1: agent('a1', 'running'), a2: agent('a2', 'running'), a3: agent('a3', 'running') }, version: 1 })
  on('state.get', (_, e) => ({ value: held.get(e.key) ?? { value: undefined, version: 0 } }))
  on('state.set', (_, e) => {
    const version = (held.get(e.key)?.version ?? 0) + 1
    held.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } }
  })
  paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await previewOf(ui)).toMatch(/🤖 3▶ 0! 0✓ 0✗ {2}💵 \$0\.30 {2}3\.0k/)
  expect(await previewOf(ui)).not.toMatch(/2▶/)
  await ui.unmount()
})

test('where a surface has no Client regions the chips are Buttons that pick, and the move buttons edit the draft', async ($, on) => {
  const { entries } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'w-cachePrice' })
  await ui.press({ key: 'mv-toggle' })
  expect(entries.settings).toEqual({ preset: 'full' })
  expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeDefined()
  await ui.press({ key: 'save' })
  expect((entries.settings as { preset: string }).preset).toBe('custom')
  await ui.unmount()
})

test('the model chip and the preview show the model with the last effort, even when the model changed', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' }, lastEffort: 'high' })
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await chipOf(ui, 'model'))?.text).toBe('✨ Opus 5.5 High')
    expect(await previewOf(ui)).toMatch(/✨ Opus 5\.5 High/)
    await ui.unmount()
  }
})

test('the terminal band position is a draft choice: Save stores it, the default is under the prompt', async ($, on) => {
  const { saved, entries } = paneStore(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await opt(ui, 'position-above')
  expect(entries.settings).toBeUndefined()
  await ui.press({ key: 'save' })
  expect(saved()).toMatchObject({ position: 'above' })
  await opt(ui, 'position-below')
  await ui.press({ key: 'cancel' })
  expect(saved()).toMatchObject({ position: 'above' })
  await ui.unmount()
})

const ROW_TITLES = ['MODEL', 'EFFORT', 'PROGRESS', 'TOKENS', 'COST', 'TIME']
const FIELDS = ['model', 'effort', 'progress', 'tokens', 'cost', 'elapsed']

test('the Rows tab is one box of field chips with titles, a legend of select and on/off, and no sparkline', async ($, on) => {
  const { entries } = paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab-rows' })
    expect(await ui.findAll({ key: 'board' })).toHaveLength(1)
    const texts = await textsOf(ui)
    expect(texts).not.toMatch(/Sparkline|spark/i)
    for (const f of FIELDS) {
      // The desktop's progress chip is a Button around an Svg bar, not a Client.
      if (f === 'progress' && surface === 'desktop') continue
      expect([f, (await fieldOf(ui, f))?.props.strikethrough]).toEqual([f, false])
    }
    const titles = (await Promise.all(FIELDS.filter(f => !(f === 'progress' && surface === 'desktop')).map(async f => ((await ui.findAll({ type: 'Text', in: `f-${f}` })) as { text: string }[]).map(t => t.text)))).flat()
    for (const title of ROW_TITLES) if (!(title === 'PROGRESS' && surface === 'desktop')) expect(titles).toContain(title)
    const caps = ((await ui.findAll({ type: 'Text' })) as { text: string; props: { backgroundColor?: string } }[])
      .filter(t => t.props.backgroundColor === '#3a3a3a')
      .map(t => t.text.trim())
    expect(caps).toEqual(['← →', 'Space', 'S', 'C'])
    expect(texts).toContain('Select')
    expect(texts).not.toContain('Move')
    expect(texts).toContain('PROGRESS BAR')
    expect(texts).not.toMatch(/agent_progress tool/)
    expect(entries.settings).toEqual({ preset: 'full' })
    await ui.press({ key: 'tab-band' })
    await ui.unmount()
  }
})

test('the arrows only select a field and space turns it off in place; Save writes the field', async ($, on) => {
  const { saved, entries } = paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab-rows' })
    await click(ui, 'model', 'f')
    expect(await textsOf(ui)).toContain('Model:')
    await ui.key({ key: 'right', in: 'f-model' })
    expect(await textsOf(ui)).toMatch(/Effort:/)
    await ui.key({ key: 'right', in: 'f-model' })
    expect(await textsOf(ui)).toMatch(/Progress:/)
    await ui.key({ key: 'left', in: 'f-model' })
    // Selecting changes nothing and the chips stay where they are.
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
    expect((await ui.findAll({ type: 'Client' }) as { key?: string; props?: { key?: string } }[]).map(c => c.key ?? c.props?.key).filter(k => k?.startsWith('f-'))).toEqual(
      FIELDS.filter(f => !(f === 'progress' && surface === 'desktop')).map(f => `f-${f}`),
    )
    // Space acts on the selected field (effort), even though the keys sit with the chip clicked.
    await ui.key({ key: ' ', in: 'f-model' })
    expect(entries.settings).toEqual({ preset: 'full' })
    expect((await fieldOf(ui, 'effort'))?.props.strikethrough).toBe(true)
    expect((await fieldOf(ui, 'model'))?.props.strikethrough).toBe(false)
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeDefined()
    await ui.key({ key: 's', in: 'f-model' })
    expect(saved()).toMatchObject({ rowFields: { effort: false, model: true, cost: true } })
    expect(saved()).not.toHaveProperty('rowFields.spark')
    await ui.key({ key: ' ', in: 'f-model' })
    await ui.key({ key: 'c', in: 'f-model' })
    expect((await fieldOf(ui, 'effort'))?.props.strikethrough).toBe(true)
    await ui.press({ key: 'tab-band' })
    await ui.unmount()
    entries.settings = { preset: 'full' }
  }
})

test('the picked field has the grey ground and the marker; each field has its sentence', async ($, on) => {
  paneStore(on)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab-rows' })
    for (const [f, name] of [['model', 'Model'], ['effort', 'Effort'], ['progress', 'Progress'], ['tokens', 'Tokens'], ['cost', 'Cost'], ['elapsed', 'Time']]) {
      if (f === 'progress' && surface === 'desktop') {
        await ui.press({ key: 'f-progress' })
      } else await click(ui, f!, 'f')
      const line = (await textsOf(ui)).match(new RegExp(`${name}:(.*?)Preview`))
      expect(line?.[1]?.trim().length ?? 0).toBeGreaterThan(20)
    }
    const titles = (await ui.findAll({ type: 'Text', in: 'f-elapsed' })) as { text: string }[]
    expect(titles.map(t => t.text)).toContain('▸ TIME')
    await ui.press({ key: 'tab-band' })
    await ui.unmount()
  }
})

test('the preview is a real agent card that follows the draft fields', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab-rows' })
    expect(await ui.find({ type: 'Text', text: 'Preview' })).toMatchObject({ props: { bold: true } })
    const card = (await ui.find({ key: 'item-sample' })) as { props: Record<string, unknown> } | undefined
    expect(card?.props).toMatchObject(
      surface === 'desktop'
        ? { borderStyle: 'round', borderColor: '#22d3ee55', backgroundColor: '#0f172acc', mono: true }
        : { borderStyle: 'round', borderColor: '#22d3ee' },
    )
    const whole = await previewOf(ui)
    expect(whole).toMatch(/Read the code/)
    for (const shown of ['Opus 5.5', 'High', '12k', '\\$0\\.42', '1:23']) expect(whole).toMatch(new RegExp(shown))
    // Each field off takes its figure off the card; nothing is stored.
    const gone: [string, string][] = [['model', 'Opus'], ['effort', 'High'], ['tokens', '12k'], ['cost', '0.42'], ['elapsed', '1:23']]
    for (const [f, text] of gone) {
      await click(ui, f, 'f')
      await ui.key({ key: ' ', in: `f-${f}` })
      expect(await previewOf(ui)).not.toContain(text)
      await ui.key({ key: ' ', in: `f-${f}` })
      expect(await previewOf(ui)).toContain(text)
    }
    if (surface === 'desktop') {
      await ui.press({ key: 'tab-band' })
      await ui.unmount()
      continue
    }
    const bar = async () => ((await ui.find({ key: 'item-sample' })) ? JSON.stringify(await ui.find({ key: 'item-sample' })) : '')
    const withBar = (await bar()).length
    await ui.key({ key: ' ', in: 'f-progress' })
    expect((await bar()).length).toBeLessThan(withBar)
    await ui.key({ key: 'c', in: 'f-progress' })
    await ui.press({ key: 'tab-band' })
    await ui.unmount()
  }
})

test('where a surface has no Client regions the Rows tab has a toggle button per field and the same preview', async ($, on) => {
  const { entries } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'tab-rows' })
  expect(await previewOf(ui)).toContain('0.42')
  await opt(ui, 'field-cost')
  expect(await previewOf(ui)).not.toContain('0.42')
  expect(entries.settings).toEqual({ preset: 'full' })
  await ui.press({ key: 'cancel' })
  expect(await previewOf(ui)).toContain('0.42')
  await ui.unmount()
})

test('the toggles change the draft; Save writes scope, row fields, alerts and the ding', async ($, on) => {
  const { saved, entries } = paneStore(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'scope-all' })).toBeUndefined()
  await ui.press({ key: 'tab-rows' })
  await opt(ui, 'scope-all')
  await click(ui, 'model', 'f')
  await ui.key({ key: 'right', in: 'f-model' })
  await ui.key({ key: 'right', in: 'f-model' })
  await ui.key({ key: 'right', in: 'f-model' })
  await ui.key({ key: 'right', in: 'f-model' })
  await ui.key({ key: ' ', in: 'f-model' })
  await ui.press({ key: 'tab-behavior' })
  await opt(ui, 'alert-stuck')
  await opt(ui, 'ding')
  expect(entries.settings).toBeUndefined()
  await ui.press({ key: 'save' })
  expect(saved()).toMatchObject({
    progressScope: 'all',
    rowFields: { cost: false, tokens: true },
    alerts: { stuck: false, reply: true },
    ding: false,
  })
  await ui.unmount()
})

test('stored settings of a broken shape draw the defaults', async ($, on) => {
  paneStore(on, { settings: 'nonsense' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'o-preset-full' })).toBeDefined()
  await ui.unmount()
})

type Ctx = Engine

// Every hook beneath the plugin is registered before the first call on `$`.
const world = (on: On, settings?: object, refused: string[] = []) => {
  const clock = mock.clock(on, { now: 1000 })
  const kept = store(on, settings ? { settings } : {})
  const toasts: string[] = []
  const dings: unknown[] = []
  const prompts: string[] = []
  const registered: string[] = []
  const commands: string[] = []
  const order: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('audio.play', (_, e) => {
    dings.push(e.clip)
    return { value: undefined }
  })
  on('agent.spawn', (_, e) => {
    prompts.push(e.prompt)
    return { model: 'claude-sonnet-5-5', agentId: `a${prompts.length}` }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => {
    commands.push(e.name)
    order.push(`command ${e.name}`)
    if (refused.includes(e.name)) throw new Error(`${e.name} is refused`)
    return { value: { command: e.name } }
  })
  on('tool.register', (_, e) => {
    registered.push(e.name)
    order.push(`tool ${e.name}`)
    return { value: { tool: e.name } }
  })
  on('agent.list', () => ({ value: [] }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return { clock, ...kept, toasts, dings, prompts, registered, commands, order }
}

const start = ($: Ctx) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

const spawn = ($: Ctx, subagentType = 'general-purpose') =>
  $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'Look around.',
    description: 'Look around',
    subagentType,
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-sonnet-5-5',
    background: false,
    fork: false,
  })

const finish = ($: Ctx, o: { reason: 'answer' | 'aborted'; agentId?: string }) =>
  $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: o.reason === 'aborted', turnId: 't1', ...o })

test('/dash opens the settings pane', async ($, on) => {
  const opened: unknown[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  const r = await $.command.run({ command: 'dash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(opened[0]).toMatchObject({ id: 'dashboard-settings' })
  expect(r.text).toBeDefined()
})

test('a refused command name does not stop the tool or the other commands', async ($, on) => {
  const w = world(on, undefined, ['weekly', 'dash', 'dash-agents'])
  await start($)
  expect(w.registered).toEqual(['agent_progress'])
  expect(w.commands).toEqual(['weekly', 'dash', 'dash-agents'])
})

test('the tool is registered before any command', async ($, on) => {
  const w = world(on)
  await start($)
  expect(w.order[0]).toBe('tool agent_progress')
  expect(w.order).toHaveLength(4)
})

test('the agent_progress tool is registered and sets the calling agent\'s plan', async ($, on) => {
  const w = world(on)
  await start($)
  expect(w.registered).toEqual(['agent_progress'])

  await spawn($)
  const r = await $.tool.call({ tool: TOOL, done: 2, total: 5, step: 'Reading', agentId: 'a1' })
  expect(r).toMatchObject({ result: 'ok' })

  const ui = await $.ui.mount({
    plugin: 'dashboard',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'dashboard-agents',
    props: { ...PANE.props, title: 'Dashboard agents' },
  })
  // ▰▱ glyphs on the terminal: a share of the 16 cells filled, then the track.
  const runs = ((await ui.find({ key: 'bar-a1' }))?.children ?? []) as { props: { color?: string }; children: string[] }[]
  expect(runs.map(r => r.props.color)).toEqual([barColor('running'), trackTerminal()])
  expect(runs.map(r => r.children.join(''))).toEqual(['▰▰▰▰▰▰', '▱▱▱▱▱▱▱▱▱▱'])
  expect(await ui.find({ key: 'count-a1' })).toBeUndefined()
  await ui.unmount()
})

test('a bad progress call answers ok and changes no unknown agent', async ($, on) => {
  world(on)
  await start($)
  const r = await $.tool.call({ tool: TOOL, done: 'x', total: -3, agentId: 'zz' })
  expect(r).toMatchObject({ result: 'ok' })
})

test('a subagent is asked to report its steps, a quick type only when the scope is all', async ($, on) => {
  const w = world(on)
  await start($)
  await spawn($)
  await spawn($, 'Explore')
  w.entries.settings = { progressScope: 'all' }
  await spawn($, 'Explore')
  expect(w.prompts[0]).toContain('agent_progress')
  expect(w.prompts[1]).toBe('Look around.')
  expect(w.prompts[2]).toContain('agent_progress')
})

test('a finished agent toasts once and dings', async ($, on) => {
  const w = world(on)
  await start($)
  await spawn($)
  await w.clock.advance(1000)
  await finish($, { reason: 'answer', agentId: 'a1' })
  await w.clock.advance(1000)
  expect(w.toasts.filter(t => t.startsWith('✅ Look around'))).toHaveLength(1)
  expect(w.dings).toEqual([{ asset: 'assets/ding.wav' }])
  await w.clock.advance(5000)
  expect(w.toasts.filter(t => t.startsWith('✅ Look around'))).toHaveLength(1)
})

test('an interrupted agent reads stopped and never toasts finished', async ($, on) => {
  const w = world(on)
  await start($)
  await spawn($)
  await finish($, { reason: 'aborted', agentId: 'a1' })
  await w.clock.advance(2000)
  expect(w.toasts.some(t => t.startsWith('⏹️ Look around'))).toBe(true)
  expect(w.toasts.some(t => t.startsWith('✅ Look around'))).toBe(false)
})

test('an agent with no step for 90 s toasts stuck, with no ding', async ($, on) => {
  const w = world(on)
  await start($)
  await spawn($)
  await w.clock.advance(95_000)
  expect(w.toasts.filter(t => t.startsWith('⚠️ Look around'))).toHaveLength(1)
  expect(w.dings).toHaveLength(0)
})

test('the ding off keeps the toast', async ($, on) => {
  const w = world(on, { ding: false })
  await start($)
  await spawn($)
  await finish($, { reason: 'answer', agentId: 'a1' })
  await w.clock.advance(1000)
  expect(w.toasts.length).toBeGreaterThan(0)
  expect(w.dings).toHaveLength(0)
})

test('the main reply toasts its steps and cost', async ($, on) => {
  const w = world(on)
  // eslint-disable-next-line require-yield
  on('turn.step', async function* () {
    return {
      turnId: 't1',
      index: 0,
      answer: 'hi',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-sonnet-4-5' },
    } as never
  })
  await start($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 1 })) void _
  await finish($, { reason: 'answer' })
  expect(w.toasts.some(t => /^✅ Claude replied · 🔁 1 · 💰 /.test(t))).toBe(true)
  // The chat's own reply has its own, fuller chime.
  expect(w.dings).toEqual([{ asset: 'assets/reply.wav' }])
})

test('on Windows the sound plays through PowerShell, and the engine player takes over when that fails', async ($, on) => {
  const w = world(on)
  on('session.info', () => ({ value: { platform: 'windows' } }) as never)
  let exitCode = 0
  const ran: string[][] = []
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    return { value: { exitCode, stdout: '', stderr: '' } } as never
  })
  await start($)
  await spawn($)
  await finish($, { reason: 'answer', agentId: 'a1' })
  await w.clock.advance(1000)
  expect(ran).toHaveLength(1)
  expect(ran[0]?.slice(0, 3)).toEqual(['powershell', '-NoProfile', '-NonInteractive'])
  expect(ran[0]?.[4]).toMatch(/SoundPlayer '.*assets\\ding\.wav'/)
  expect(w.dings).toHaveLength(0)
  exitCode = 1
  await spawn($)
  await finish($, { reason: 'answer', agentId: 'a2' })
  await w.clock.advance(1000)
  expect(ran.length).toBeGreaterThan(1)
  expect(w.dings).toEqual([{ asset: 'assets/ding.wav' }])
})

test('space on an off widget turns it on where it stands, once', async ($, on) => {
  const { saved } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await click(ui, 'weekly')
  await ui.key({ key: ' ', in: 'w-weekly' })
  await ui.press({ key: 'save' })
  const { custom } = saved() as { custom: Slots }
  expect(custom.flat().filter(slot => slot.id === 'weekly')).toHaveLength(1)
  expect(slotIds(custom)).toEqual(slotIds(PRESET_FULL))
  expect(slotFlags(custom)[1]).toEqual([1, 0, 1, 1])
  await ui.unmount()
})

const agentsPane = ($: Ctx) =>
  $.ui.mount({
    plugin: 'dashboard',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'dashboard-agents',
    props: { ...PANE.props, title: 'Dashboard agents' },
  })

test('a step stores the answering model and effort on the agent, and the pane shows them', async ($, on) => {
  world(on)
  on('turn.step', async function* () {
    return {
      turnId: 't1',
      index: 0,
      answer: 'hi',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-haiku-4-5' },
    } as never
  })
  await start($)
  await spawn($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-haiku-4-5', effort: 'high', messageCount: 1, agentId: 'a1' })) void _
  const ui = await agentsPane($)
  expect((await ui.find({ key: 'model-a1' }))?.text).toBe('Haiku 4.5')
  expect((await ui.find({ key: 'effort-a1' }))?.text).toBe('High')
  await ui.unmount()
})

test('an agent in a long tool call is not stuck, nor right after the call returns', async ($, on) => {
  const w = world(on)
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  on('tool.run', { tool: 'Bash' }, async () => {
    await gate
    return { result: 'built' }
  })
  await start($)
  await spawn($)
  const call = $.tool.call({ tool: 'Bash', command: 'build', agentId: 'a1', tool_use_id: 'toolu_9' } as never)
  await w.clock.advance(95_000)
  expect(w.toasts.filter(t => t.startsWith('⚠️ Look around'))).toHaveLength(0)
  release()
  await call
  await w.clock.advance(2000)
  expect(w.toasts.filter(t => t.startsWith('⚠️ Look around'))).toHaveLength(0)
})

const submitPrompt = ($: Ctx, text: string) =>
  $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })

// A chat's plugin state, kept in memory; `held` is what the plugin wrote.
const keepState = (on: On, initial: Record<string, unknown> = {}) => {
  const held = new Map<string, { value: unknown; version: number }>(
    Object.entries(initial).map(([k, value]) => [k, { value, version: 1 }]),
  )
  on('state.get', (_, e) => ({ value: held.get(e.key) ?? { value: undefined, version: 0 } }))
  on('state.set', (_, e) => {
    const version = (held.get(e.key)?.version ?? 0) + 1
    held.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } }
  })
  return held
}

const promptIndexOf = (held: ReturnType<typeof keepState>, id: string) =>
  (held.get('agents')?.value as Record<string, { promptIndex: number }>)[id]?.promptIndex

test('the prompt count lives in state: a spawn after a reload belongs to the current prompt group', async ($, on) => {
  world(on)
  // A chat reloaded at its 4th prompt: the state kept N while the module restarted.
  const held = keepState(on, { promptCount: 4 })
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  await start($)
  await submitPrompt($, 'again')
  expect(held.get('promptCount')?.value).toBe(5)
  await spawn($)
  expect(promptIndexOf(held, 'a1')).toBe(5)
  const ui = await agentsPane($)
  expect(await ui.find({ key: 'row-a1' })).toBeDefined()
  expect(await ui.find({ key: 'group-5' })).toBeDefined()
  await ui.unmount()
})

test('a spawn from a known agent belongs to that agent\'s prompt, not the current one', async ($, on) => {
  world(on)
  const held = keepState(on, { promptCount: 3 })
  await start($)
  const parent = { id: 'p', title: 'Parent', type: 'general-purpose', kind: 'subagent', promptIndex: 2, startedAt: 1, lastStepAt: 1, status: 'running', steps: 0, tokens: 0, usd: 0 }
  held.set('agents', { value: { p: parent }, version: 1 })
  await $.agent.spawn({
    tool_use_id: 'toolu_2',
    prompt: 'Dig.',
    description: 'Dig',
    subagentType: 'general-purpose',
    parentAgentId: 'p',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-sonnet-5-5',
    background: false,
    fork: false,
  })
  expect(promptIndexOf(held, 'a1')).toBe(2)
})

test('an engine-injected prompt opens no group, a normal one stores its first line', async ($, on) => {
  world(on)
  const held = keepState(on, { promptCount: 1 })
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  await start($)
  await $.prompt.submit({ text: 'a task finished', wait: false, origin: { kind: 'composer' }, isMeta: true })
  expect(held.get('promptCount')?.value).toBe(1)
  await submitPrompt($, '\n  Fix   the\tbug  \nand more')
  expect(held.get('promptCount')?.value).toBe(2)
  expect((held.get('prompts')?.value as Record<string, { text: string }>)['2']?.text).toBe('Fix the bug')
})

test('an agent in a long request is not stuck, and a request that throws is no longer in flight', async ($, on) => {
  const w = world(on)
  const held = keepState(on)
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  let isFailing = false
  on('turn.step', async function* () {
    await gate
    if (isFailing) throw new Error('boom')
    return { turnId: 't1', index: 0, answer: 'hi', toolUses: [], stopReason: 'end_turn' } as never
  })
  await start($)
  await spawn($)
  const inRequest = () => (held.get('agents')?.value as Record<string, { inRequest?: boolean }>).a1?.inRequest
  const step = async () => {
    for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-haiku-4-5', messageCount: 1, agentId: 'a1' })) void _
  }
  isFailing = true
  const call = step().catch(() => undefined)
  await w.clock.advance(95_000)
  expect(inRequest()).toBe(true)
  expect(w.toasts.filter(t => t.startsWith('⚠️ Look around'))).toHaveLength(0)
  release()
  await call
  expect(inRequest()).toBe(false)
})

const HOUR = 3_600_000
const ended = (id: string, promptIndex: number, endedAt: number) => ({
  id, title: id, type: 'general-purpose', kind: 'subagent', promptIndex, startedAt: endedAt, lastStepAt: endedAt, endedAt,
  status: 'completed', steps: 1, tokens: 0, usd: 0,
})
const idsOf = (held: ReturnType<typeof keepState>) => Object.keys(held.get('agents')?.value as object).sort()

test('opening the chat runs the 12 h cleanup', async ($, on) => {
  world(on)
  const held = keepState(on, { agents: { a: ended('a', 1, -13 * HOUR), b: ended('b', 2, -HOUR) } })
  await start($)
  expect(idsOf(held)).toEqual(['b'])
})

// No session start here: its 1 s timer would fire thousands of times as the clock moves 12 h.
test('a prompt runs the cleanup, then not again for 12 hours', async ($, on) => {
  const w = world(on)
  const held = keepState(on, { agents: { a: ended('a', 1, -13 * HOUR) } })
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  await submitPrompt($, 'first')
  expect(idsOf(held)).toEqual([])

  held.set('agents', { value: { b: ended('b', 2, -13 * HOUR) }, version: 9 })
  await w.clock.advance(HOUR)
  await submitPrompt($, 'soon after')
  expect(idsOf(held)).toEqual(['b'])

  await w.clock.advance(12 * HOUR)
  await submitPrompt($, 'next day')
  expect(idsOf(held)).toEqual([])
})

test('the plan bar is a chip in a frame of its own: space switches it, the arrows do not move it, Save writes it', async ($, on) => {
  const { saved } = paneStore(on, { settings: { preset: 'full' } })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'plan-frame' })).toBeDefined()
    expect((await chipOf(ui, 'plan'))?.props.strikethrough).toBe(true)
    expect(await ui.find({ key: 'w-plan' })).toBeDefined()
    await click(ui, 'plan')
    expect(await textsOf(ui)).toMatch(/Plan bar: Plan progress on its own line/)
    // The arrows leave it where it is, and the layout alone.
    await ui.key({ key: 'right', in: 'w-plan' })
    await ui.key({ key: 'down', in: 'w-plan' })
    expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
    await ui.key({ key: ' ', in: 'w-plan' })
    expect((await chipOf(ui, 'plan'))?.props.strikethrough).toBe(false)
    // The preview draws the band's own bar: a thin Svg on the desktop, ▰▱ runs on the terminal.
    if (surface === 'desktop') expect(JSON.stringify(await ui.find({ type: 'Svg' }))).toContain('plan')
    else expect(await previewOf(ui)).toMatch(/📋 3\/5.*▰.*▱.*Reading code/)
    expect(await previewOf(ui)).toMatch(/Reading code/)
    await ui.press({ key: 'save' })
    expect(saved()).toMatchObject({ plan: true })
    expect((saved() as { custom: Slots }).custom.flat().map(s => s.id)).not.toContain('plan')
    await ui.key({ key: ' ', in: 'w-plan' })
    await ui.press({ key: 'save' })
    expect(saved()).toMatchObject({ plan: false })
    await ui.unmount()
  }
})

test('THEME is the desktop app\'s row and POSITION the terminal\'s, and no other row depends on the surface', async ($, on) => {
  paneStore(on, { settings: { preset: 'full' } })
  const rows = async (surface: 'terminal' | 'desktop') => {
    const ui = await $.ui.mount({ ...PANE, surface })
    const texts = await textsOf(ui)
    const keys = ['o-preset-full', 'o-appearance-auto', 'o-position-below'].map(k => k)
    const found = await Promise.all(keys.map(async k => (await ui.find({ key: k })) !== undefined))
    await ui.unmount()
    return { texts, found }
  }
  const terminal = await rows('terminal')
  expect(terminal.found).toEqual([true, false, true])
  expect(terminal.texts).toMatch(/POSITION/)
  expect(terminal.texts).not.toMatch(/THEME|COLOURS/)
  const desktop = await rows('desktop')
  expect(desktop.found).toEqual([true, true, false])
  expect(desktop.texts).toMatch(/THEME/)
  expect(desktop.texts).not.toMatch(/POSITION|COLOURS/)
})

test('an option is a region of its own: a click presses it, then S saves and C cancels without a chip picked', async ($, on) => {
  const { entries } = paneStore(on, { settings: { preset: 'full' } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await click(ui, 'position-above', 'o')
  expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeDefined()
  await ui.key({ key: 'c', in: 'o-position-above' })
  expect(await ui.find({ type: 'Text', text: /Unsaved changes/ })).toBeUndefined()
  await ui.key({ key: ' ', in: 'o-position-above' })
  await ui.key({ key: 's', in: 'o-position-above' })
  expect((entries.settings as { position: string }).position).toBe('above')
  await ui.unmount()
})
