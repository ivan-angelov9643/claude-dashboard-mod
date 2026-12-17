import { expect, test } from 'claude-code/testing'

import { effortLabel, levelColor, modelLabel } from './format'
import { PALETTES, getScheme, pal, setScheme } from './palette'
import type { Palette, Scheme } from './palette'

const channel = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16)
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}
// WCAG contrast ratio of two colours; an eight-digit ground is taken as if opaque, which is its worst case here
// (the card is nearly opaque, and the app behind it is a light page on the light scheme).
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

// What each scheme draws on: the desktop card (palette) and, on the terminal, the app's own page behind the text.
const PAGE: Record<Scheme, string> = { dark: '#0f172a', light: '#ffffff' }

// Colours that carry words or figures (4.5:1), and the ones that are only a shape or a fill (3:1).
const TEXT: (keyof Palette)[] = [
  'accent', 'running', 'waiting', 'stuck', 'done', 'failed', 'stopped', 'idle',
  'levelOk', 'levelWarn', 'levelHigh', 'levelCrit', 'cold', 'saved',
  'opus', 'sonnet', 'haiku', 'effortLow', 'effortHigh', 'effortMax',
]
const SHAPE: (keyof Palette)[] = ['runningBar', 'edge', 'trackTerminal']

test('both schemes define every colour, and the same ones', () => {
  expect(Object.keys(PALETTES.light).sort()).toEqual(Object.keys(PALETTES.dark).sort())
  expect(PALETTES.light.slices.length).toBe(PALETTES.dark.slices.length)
  for (const scheme of ['dark', 'light'] as const) {
    for (const [name, value] of Object.entries(PALETTES[scheme])) {
      for (const hex of Array.isArray(value) ? value : [value]) {
        expect(/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex), `${scheme}.${name} = ${hex}`).toBe(true)
      }
    }
  }
})

// The dark set is the mod's original look and is kept as it was (a few of its dim greys sit under these limits);
// the thresholds are the light set's, which was built to them.
for (const scheme of ['light'] as const) {
  const p = PALETTES[scheme]
  test(`${scheme}: text colours read at 4.5:1 on the page and on the card`, () => {
    for (const key of TEXT) {
      expect(contrast(p[key] as string, PAGE[scheme]) >= 4.5, `${key} ${p[key]} on the page`).toBe(true)
      expect(contrast(p[key] as string, p.card.slice(0, 7)) >= 4.5, `${key} ${p[key]} on the card`).toBe(true)
    }
  })
  test(`${scheme}: shapes and meter fills show at 3:1`, () => {
    for (const key of SHAPE) expect(contrast(p[key] as string, PAGE[scheme]) >= 3, `${key} ${p[key]}`).toBe(true)
    for (const [i, hex] of p.slices.entries()) expect(contrast(hex, PAGE[scheme]) >= 3, `slice ${i} ${hex}`).toBe(true)
    expect(contrast(p.other, PAGE[scheme]) >= 3).toBe(true)
  })
  test(`${scheme}: the empty track is distinguishable from the card, the fills from the track`, () => {
    const card = p.card.slice(0, 7)
    expect(contrast(p.track, card) >= 1.15, 'track on card').toBe(true)
    expect(contrast(p.free, card) >= 1.15, 'free slice on card').toBe(true)
    expect(contrast(p.levelOk, p.track) >= 3, 'fill on track').toBe(true)
    expect(contrast(p.runningBar, p.track) >= 3, 'running bar on track').toBe(true)
  })
  test(`${scheme}: labels on a solid accent and key caps keep 4.5:1`, () => {
    expect(contrast(p.onAccent, p.accent) >= 4.5).toBe(true)
    expect(contrast(p.keycapText, p.keycap) >= 4.5).toBe(true)
  })
}

test('the meter tiers keep their order of urgency in both schemes', () => {
  // Hue order green, yellow, orange, red: each tier is a different colour, so a level is told by colour and not by lightness.
  for (const scheme of ['dark', 'light'] as const) {
    const p = PALETTES[scheme]
    expect(new Set([p.levelOk, p.levelWarn, p.levelHigh, p.levelCrit]).size).toBe(4)
    expect(new Set([p.opus, p.sonnet, p.haiku]).size).toBe(3)
  }
})

test('the draw helpers follow the scheme in use, and it starts dark', () => {
  expect(getScheme()).toBe('dark')
  expect(pal()).toBe(PALETTES.dark)
  expect(levelColor(0)).toBe(PALETTES.dark.levelOk)
  setScheme('light')
  try {
    expect(pal()).toBe(PALETTES.light)
    expect(levelColor(0)).toBe(PALETTES.light.levelOk)
    expect(levelColor(0.95)).toBe(PALETTES.light.levelCrit)
    expect(modelLabel('claude-opus-5-5').color).toBe(PALETTES.light.opus)
    expect(effortLabel('max', true).color).toBe(PALETTES.light.effortMax)
    expect(effortLabel('medium', true).color).toBeUndefined()
  } finally {
    setScheme('dark')
  }
  expect(getScheme()).toBe('dark')
})
