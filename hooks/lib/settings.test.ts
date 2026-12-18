import { expect, test } from 'claude-code/testing'

import {
  DEFAULTS,
  PRESETS,
  WIDGET_IDS,
  bandLines,
  layoutOf,
  moveWidget,
  normalizeSettings,
  toggleWidget,
} from './settings'
import type { Layout } from './settings'

const ids = (l: Layout) => l.map(row => row.map(slot => slot.id))
const flags = (l: Layout) => l.map(row => row.map(slot => (slot.on ? 1 : 0)))

test('every preset places each widget once, and only the flags and lines differ', () => {
  for (const layout of Object.values(PRESETS)) {
    expect(layout.flat().map(slot => slot.id).sort()).toEqual([...WIDGET_IDS].sort())
  }
  expect(ids(PRESETS.compact)).toEqual(ids(PRESETS.full))
  expect(flags(PRESETS.full)).toEqual([[1, 1, 1, 1], [1, 0, 0, 1], [1, 1]])
  expect(flags(PRESETS.compact)).toEqual([[1, 1, 1, 1], [1, 0, 0, 0], [0, 0]])
  expect(bandLines({ ...DEFAULTS, preset: 'minimal' })).toEqual([['cacheTimer', 'ctx', 'agents']])
})

test('bandLines keeps the widgets that are on and drops an empty line', () => {
  expect(bandLines(DEFAULTS)).toEqual([['cacheTimer', 'cachePrice', 'ctx', 'model'], ['agents', 'dayCost'], ['lastPrompt', 'project']])
  expect(bandLines({ ...DEFAULTS, preset: 'compact' })).toEqual([['cacheTimer', 'cachePrice', 'ctx', 'model'], ['agents']])
})

test('toggleWidget flips a widget where it stands and leaves the preset alone', () => {
  const before = JSON.stringify(PRESETS.full)
  const off = toggleWidget(DEFAULTS, 'model')
  expect(off.preset).toBe('custom')
  expect(ids(layoutOf(off))).toEqual(ids(PRESETS.full))
  expect(flags(layoutOf(off))[0]).toEqual([1, 1, 1, 0])
  expect(bandLines(off)[0]).toEqual(['cacheTimer', 'cachePrice', 'ctx'])
  expect(bandLines(toggleWidget(off, 'weekly'))[1]).toEqual(['agents', 'weekly', 'dayCost'])
  expect(flags(layoutOf(toggleWidget(off, 'model')))).toEqual(flags(PRESETS.full))
  expect(JSON.stringify(PRESETS.full)).toBe(before)
  expect(DEFAULTS.preset).toBe('full')
})

test('moveWidget swaps within the line and stops at its edge', () => {
  const s = moveWidget(DEFAULTS, 'ctx', 'left')
  expect(s.preset).toBe('custom')
  expect(ids(layoutOf(s))[0]).toEqual(['cacheTimer', 'ctx', 'cachePrice', 'model'])
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'cacheTimer', 'left')))).toEqual(ids(PRESETS.full))
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'project', 'right')))).toEqual(ids(PRESETS.full))
  // A move that goes nowhere changes nothing, the preset included.
  expect(moveWidget(DEFAULTS, 'cacheTimer', 'up')).toBe(DEFAULTS)
})

test('up and down move a widget to the line above or below and swap nothing', () => {
  const down = moveWidget(DEFAULTS, 'cachePrice', 'down')
  expect(ids(layoutOf(down))).toEqual([
    ['cacheTimer', 'ctx', 'model'],
    ['agents', 'cachePrice', 'hint', 'weekly', 'dayCost'],
    ['lastPrompt', 'project'],
  ])
  // The switch travels with the widget: cachePrice stays on, and no other widget changes its own.
  expect(flags(layoutOf(down))).toEqual([[1, 1, 1], [1, 1, 0, 0, 1], [1, 1]])
  // The same place of the new line, or the end of a shorter one.
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'weekly', 'down')))[2]).toEqual(['lastPrompt', 'project', 'weekly'])
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'dayCost', 'down')))[2]).toEqual(['lastPrompt', 'project', 'dayCost'])
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'agents', 'up')))).toEqual([
    ['agents', 'cacheTimer', 'cachePrice', 'ctx', 'model'],
    ['hint', 'weekly', 'dayCost'],
    ['lastPrompt', 'project'],
  ])
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'cacheTimer', 'up')))).toEqual(ids(PRESETS.full))
  expect(ids(layoutOf(moveWidget(DEFAULTS, 'project', 'down')))).toEqual(ids(PRESETS.full))
})

test('layoutOf follows the preset, or custom', () => {
  expect(layoutOf({ ...DEFAULTS, preset: 'minimal' })).toEqual(PRESETS.minimal)
  const custom: Layout = [[{ id: 'hint', on: true }]]
  expect(layoutOf({ ...DEFAULTS, preset: 'custom', custom })).toEqual(custom)
})

test('normalizeSettings of nothing is the defaults', () => {
  expect(normalizeSettings(null)).toEqual(DEFAULTS)
  expect(normalizeSettings(undefined)).toEqual(DEFAULTS)
  expect(normalizeSettings('x')).toEqual(DEFAULTS)
})

test('normalizeSettings keeps valid fields and defaults the rest', () => {
  const s = normalizeSettings({ preset: 'bogus', rowFields: { tokens: false }, alerts: 5 })
  expect(s.rowFields).toEqual({ ...DEFAULTS.rowFields, tokens: false })
  expect(s.preset).toBe('full')
  expect(s.alerts).toEqual(DEFAULTS.alerts)
  expect(normalizeSettings({ sort: 'cost', ding: false, filter: 'nope' })).toMatchObject({
    sort: 'cost',
    ding: false,
    filter: 'all',
  })
})

test('an old list of ids becomes on slots; unknown and repeated ids go; the missing ones are added off at the end', () => {
  const s = normalizeSettings({ preset: 'custom', custom: [['ctx', 'bogus', 7, 'ctx'], 'junk', ['hint', 'model']] })
  expect(s.preset).toBe('custom')
  expect(ids(s.custom)).toEqual([['ctx'], ['hint', 'model', 'cacheTimer', 'cachePrice', 'agents', 'lastPrompt', 'project', 'weekly', 'dayCost']])
  expect(flags(s.custom)).toEqual([[1], [1, 1, 0, 0, 0, 0, 0, 0, 0]])
  expect(s.custom.flat().map(slot => slot.id).sort()).toEqual([...WIDGET_IDS].sort())
})

test('a stored slot layout keeps its flags and is completed the same way', () => {
  const s = normalizeSettings({ custom: [[{ id: 'ctx', on: false }, { id: 'model' }], [{ id: 'ctx', on: true }]] })
  expect(ids(s.custom)[0]?.slice(0, 2)).toEqual(['ctx', 'model'])
  expect(flags(s.custom)[0]?.slice(0, 3)).toEqual([0, 1, 0])
  expect(s.custom.flat()).toHaveLength(WIDGET_IDS.length)
  expect(normalizeSettings({ custom: [] }).custom).toEqual([WIDGET_IDS.map(id => ({ id, on: false }))])
  expect(normalizeSettings({ custom: 'x' }).custom).toEqual(PRESETS.full)
})

test('the terminal band is under the prompt unless the stored position says above', () => {
  expect(normalizeSettings(undefined).position).toBe('below')
  expect(normalizeSettings({ position: 'above' }).position).toBe('above')
  expect(normalizeSettings({ position: 'sideways' }).position).toBe('below')
})

test('the plan line is off by default, kept when stored, and has no place in the layout', () => {
  expect(DEFAULTS.plan).toBe(false)
  expect(normalizeSettings(undefined).plan).toBe(false)
  expect(normalizeSettings({ plan: true }).plan).toBe(true)
  expect(normalizeSettings({ plan: 'yes' }).plan).toBe(false)
  expect(WIDGET_IDS as readonly string[]).not.toContain('plan')
  // An older custom layout that held it as a widget drops it.
  expect(normalizeSettings({ custom: [['ctx', 'plan']] }).custom.flat().map(slot => slot.id)).not.toContain('plan')
})
