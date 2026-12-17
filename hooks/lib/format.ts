import { pal } from './palette'

// 1250 -> '1.3k', 12000 -> '12k', 1250000 -> '1.3M'; what would round to 1000k shows as 1M.
export const k = (n: number) => {
  if (n >= 999_500) {
    const m = n / 1_000_000
    return `${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')}M`
  }
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `${Math.round(n)}`
}
export const usd = (x: number) => (x === 0 ? '$0.00' : x < 0.005 ? '<$0.01' : `$${x.toFixed(2)}`)

// 83 minutes -> '1h 23m'; under an hour '23m'; under a minute '45s'.
export const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 3600
    ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
    : s >= 60
      ? `${Math.floor(s / 60)}m`
      : `${s}s`
}

// 252 s -> '4:12'.
export const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const graphemes = (s: string) => Array.from(segmenter.segment(s), g => g.segment)

const WIDE =
  /^[\p{Emoji_Presentation}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u
const ZERO = /^[\p{M}\p{Cf}\p{Cc}]/u

// Text-style pictographs (⚠, ©) are 1 cell; with VS16 (⚠️) they draw as emoji, 2 cells.
const widthOf = (g: string) =>
  WIDE.test(g) || (g.includes('\ufe0f') && /\p{Extended_Pictographic}/u.test(g)) ? 2 : ZERO.test(g) ? 0 : 1

// Terminal columns: emoji and East Asian wide characters take 2, combining marks 0.
export const cells = (s: string) => graphemes(s).reduce((n, g) => n + widthOf(g), 0)

// A prefix of at most `w` cells; never splits a grapheme, no ellipsis.
export const cut = (s: string, w: number) => {
  let out = ''
  let used = 0
  for (const g of graphemes(s)) {
    const gw = widthOf(g)
    if (used + gw > w) break
    out += g
    used += gw
  }
  return out
}

// `s` in at most `w` cells; one that does not fit ends in "…" (a lone "…" at 1 cell, '' at 0).
export const fit = (s: string, w: number) => {
  if (w <= 0 || s === '') return ''
  if (cells(s) <= w) return s
  return w === 1 ? '…' : `${cut(s, w - 1)}…`
}

// `a b` in at most `w` cells, cut from the end: `b` first ("Sonnet 5.5 Hi…"), then `a` ("Son…").
export const fitPair = (a: string, b: string, w: number): [string, string] => {
  if (b === '') return [fit(a, w), '']
  const room = w - cells(a) - 1
  return room >= 1 ? [a, fit(b, room)] : [fit(a, w), '']
}

// Only for use inside a single Text, never between flex items.
export const padTo = (s: string, w: number, align: 'left' | 'right') => {
  const gap = ' '.repeat(Math.max(0, w - cells(s)))
  return align === 'left' ? s + gap : gap + s
}

export type ModelKey = 'opus' | 'sonnet' | 'haiku'

// 'claude-sonnet-5-5' -> { name: 'Sonnet 5.5', color }; an unknown id keeps its own name.
export const modelLabel = (model: string): { name: string; color?: string } => {
  const m = /(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(model)
  if (!m) return { name: model }
  const family = m[1] as string
  const name = `${family.charAt(0).toUpperCase()}${family.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
  return family === 'opus' || family === 'sonnet' || family === 'haiku' ? { name, color: pal()[family as ModelKey] } : { name }
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
const EFFORT: Record<Effort, { short: string; long: string; color?: 'effortLow' | 'effortHigh' | 'effortMax'; bold: boolean }> = {
  low: { short: 'Low', long: 'Low', color: 'effortLow', bold: false },
  medium: { short: 'Med', long: 'Medium', bold: false },
  high: { short: 'High', long: 'High', color: 'effortHigh', bold: true },
  xhigh: { short: 'XHi', long: 'XHigh', color: 'effortHigh', bold: true },
  max: { short: 'Max', long: 'Max', color: 'effortMax', bold: true },
}

export const effortLabel = (
  e: string | undefined,
  short: boolean,
): { text: string; color?: string; bold: boolean } => {
  if (!e) return { text: '', bold: false }
  const d = EFFORT[e as Effort]
  if (!d) return { text: e, bold: false }
  return { text: short ? d.short : d.long, ...(d.color ? { color: pal()[d.color] } : {}), bold: d.bold }
}

// Context fill (0..1): four tiers, green below 60%.
export const levelColor = (p: number) =>
  p >= 0.9 ? pal().levelCrit : p >= 0.8 ? pal().levelHigh : p >= 0.6 ? pal().levelWarn : pal().levelOk
