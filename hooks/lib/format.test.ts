import { expect, test } from 'claude-code/testing'

import { cells, cut, effortLabel, fit, fitPair, k, levelColor, mmss, modelLabel, padTo } from './format'

test('cells counts terminal columns', () => {
  expect(cells('abc')).toBe(3)
  expect(cells('⏳')).toBe(2)
  expect(cells('⚠️')).toBe(2)
  expect(cells('漢字')).toBe(4)
  expect(cells('e\u0301')).toBe(1)
})

test('cut keeps a prefix of at most w cells', () => {
  expect(cut('Sonnet 5.5', 4)).toBe('Sonn')
  expect(cut('⏳x', 1)).toBe('')
  expect(cut('⏳x', 3)).toBe('⏳x')
})

test('fit ends a cut text in an ellipsis and counts emoji as 2', () => {
  expect(fit('Sonnet 5.5', 10)).toBe('Sonnet 5.5')
  expect(fit('Sonnet 5.5', 9)).toBe('Sonnet 5…')
  expect(fit('Sonnet 5.5', 4)).toBe('Son…')
  expect(fit('Sonnet 5.5', 1)).toBe('…')
  expect(fit('Sonnet 5.5', 0)).toBe('')
  expect(fit('⏳⏳⏳', 5)).toBe('⏳⏳…')
  expect(cells(fit('⏳⏳⏳', 4))).toBeLessThanOrEqual(4)
})

test('fitPair cuts the second text first, then the first', () => {
  expect(fitPair('Sonnet 5.5', 'High', 15)).toEqual(['Sonnet 5.5', 'High'])
  expect(fitPair('Sonnet 5.5', 'High', 14)).toEqual(['Sonnet 5.5', 'Hi…'])
  expect(fitPair('Sonnet 5.5', 'High', 12)).toEqual(['Sonnet 5.5', '…'])
  expect(fitPair('Sonnet 5.5', 'High', 11)).toEqual(['Sonnet 5.5', ''])
  expect(fitPair('Sonnet 5.5', 'High', 4)).toEqual(['Son…', ''])
  expect(fitPair('Sonnet 5.5', '', 6)).toEqual(['Sonne…', ''])
})

test('padTo pads to w cells on the chosen side', () => {
  expect(padTo('ab', 4, 'left')).toBe('ab  ')
  expect(padTo('ab', 4, 'right')).toBe('  ab')
  expect(padTo('⏳', 4, 'left')).toBe('⏳  ')
})

test('modelLabel names a model and colours its family', () => {
  expect(modelLabel('claude-sonnet-5-5')).toEqual({ name: 'Sonnet 5.5', color: '#a78bfa' })
  expect(modelLabel('claude-opus-5')).toMatchObject({ name: 'Opus 5' })
  expect(modelLabel('gpt-x')).toEqual({ name: 'gpt-x' })
})

test('modelLabel colours each family', () => {
  expect(modelLabel('claude-opus-5-5').color).toBe('#e8a14a')
  expect(modelLabel('claude-sonnet-5-5').color).toBe('#a78bfa')
  expect(modelLabel('claude-haiku-5-5').color).toBe('#4ec37a')
  expect(modelLabel('claude-fable-5')).toEqual({ name: 'Fable 5' })
})

test('effortLabel shortens, colours and bolds', () => {
  expect(effortLabel('xhigh', true).text).toBe('XHi')
  expect(effortLabel('medium', false).text).toBe('Medium')
  expect(effortLabel('max', true)).toEqual({ text: 'Max', color: '#f85149', bold: true })
  expect(effortLabel(undefined, true).text).toBe('')
})

test('effortLabel pins every effort: short and long text, colour, bold', () => {
  expect(effortLabel('low', true)).toEqual({ text: 'Low', color: '#7cc0ff', bold: false })
  expect(effortLabel('low', false)).toEqual({ text: 'Low', color: '#7cc0ff', bold: false })
  expect(effortLabel('medium', true)).toEqual({ text: 'Med', bold: false })
  expect(effortLabel('medium', false)).toEqual({ text: 'Medium', bold: false })
  expect(effortLabel('high', true)).toEqual({ text: 'High', color: '#f472b6', bold: true })
  expect(effortLabel('high', false)).toEqual({ text: 'High', color: '#f472b6', bold: true })
  expect(effortLabel('xhigh', true)).toEqual({ text: 'XHi', color: '#f472b6', bold: true })
  expect(effortLabel('xhigh', false)).toEqual({ text: 'XHigh', color: '#f472b6', bold: true })
  expect(effortLabel('max', false)).toEqual({ text: 'Max', color: '#f85149', bold: true })
})

test('levelColor has four tiers with inclusive lower bounds', () => {
  expect(levelColor(1)).toBe('#f85149')
  expect(levelColor(0.9)).toBe('#f85149')
  expect(levelColor(0.89)).toBe('#fb923c')
  expect(levelColor(0.8)).toBe('#fb923c')
  expect(levelColor(0.79)).toBe('#facc15')
  expect(levelColor(0.6)).toBe('#facc15')
  expect(levelColor(0.59)).toBe('#4ade80')
  expect(levelColor(0)).toBe('#4ade80')
})

test('mmss formats minutes and zero-padded seconds', () => {
  expect(mmss(252_000)).toBe('4:12')
  expect(mmss(82_000)).toBe('1:22')
  expect(mmss(5_000)).toBe('0:05')
  expect(mmss(3_900_000)).toBe('65:00')
  expect(mmss(-1000)).toBe('0:00')
})

test('k shows thousands as k and millions as M', () => {
  expect(k(950)).toBe('950')
  expect(k(1250)).toBe('1.3k')
  expect(k(206_000)).toBe('206k')
  expect(k(999_400)).toBe('999k')
  expect(k(999_600)).toBe('1M')
  expect(k(1_000_000)).toBe('1M')
  expect(k(1_250_000)).toBe('1.3M')
  expect(k(12_000_000)).toBe('12M')
})
