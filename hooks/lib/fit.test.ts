import { expect, test } from 'claude-code/testing'

import { fitRow } from './fit'
import type { RowFields } from './fit'

const all: RowFields = { model: true, effort: true, progress: true, tokens: true, cost: true }

test('fitRow keeps every column at full width', () => {
  expect(fitRow(77, all, 10, 4)).toMatchObject({ bar: 16, barSep: 1, tokens: 5, model: 10, effort: 4, gap: 33 })
  expect(fitRow(45, all, 10, 4)).toMatchObject({ bar: 16, gap: 1 })
})

test('fitRow lets the bar grow with the row, one cell per cell, between 6 and 16', () => {
  const bar = (width: number) => fitRow(width, all, 10, 4).bar
  expect(bar(35)).toBe(6)
  expect(bar(36)).toBe(7)
  expect(bar(37)).toBe(8)
  expect(bar(45)).toBe(16)
  expect(bar(117)).toBe(16)
})

test('fitRow squeezes the bar first, and keeps a real space after it', () => {
  expect(fitRow(37, all, 10, 4)).toMatchObject({ bar: 8, barSep: 1, effort: 4, tokens: 5 })
  expect(fitRow(35, all, 10, 4)).toMatchObject({ bar: 6, barSep: 1, effort: 4, tokens: 5 })
})

test('fitRow keeps the tokens and shrinks effort, then drops it for the model', () => {
  expect(fitRow(34, all, 10, 4)).toMatchObject({ effort: 3, model: 10, bar: 6, tokens: 5 })
  expect(fitRow(32, all, 10, 4)).toMatchObject({ effort: 1, sep: 1, model: 10 })
  expect(fitRow(31, all, 10, 4)).toMatchObject({ effort: 0, sep: 0, model: 10, gap: 2 })
})

test('fitRow then cuts the model to "Son…" before the bar goes under 6, tokens and cost shrink', () => {
  expect(fitRow(29, all, 10, 4)).toMatchObject({ model: 9, bar: 6, tokens: 5, cost: 7 })
  expect(fitRow(24, all, 10, 4)).toMatchObject({ model: 4, bar: 6, tokens: 5, cost: 7 })
  expect(fitRow(23, all, 10, 4)).toMatchObject({ model: 4, bar: 5 })
  expect(fitRow(20, all, 10, 4)).toMatchObject({ model: 4, bar: 2, tokens: 5 })
  expect(fitRow(17, all, 10, 4)).toMatchObject({ bar: 2, tokens: 2, cost: 7 })
})

test('fitRow never returns a negative width and keeps every column', () => {
  for (let width = 12; width <= 80; width++) {
    const w = fitRow(width, all, 10, 4)
    for (const v of Object.values(w)) expect(v).toBeGreaterThanOrEqual(0)
    expect(w.bar).toBeGreaterThan(0)
    expect(w.barSep).toBe(1)
    expect(w.tokens).toBeGreaterThan(0)
    expect(w.cost).toBeGreaterThan(0)
    expect(w.model).toBeGreaterThan(0)
  }
})

test('fitRow handles fields turned off', () => {
  expect(fitRow(79, { ...all, effort: false }, 10, 4)).toMatchObject({ sep: 0, effort: 0 })
  expect(fitRow(79, all, 10, 3).effort).toBe(3)
  expect(fitRow(79, { ...all, progress: false, cost: false }, 10, 4)).toMatchObject({
    bar: 0,
    barSep: 0,
    cost: 0,
  })
})

test('fitRow widths plus gap always fill the row', () => {
  for (let width = 30; width <= 80; width++) {
    const { gap, ...rest } = fitRow(width, all, 10, 4)
    const sum = Object.values(rest).reduce((a, b) => a + b, 0)
    expect(sum + gap).toBe(width)
  }
})
