export type RowFields = { model: boolean; effort: boolean; progress: boolean; tokens: boolean; cost: boolean }
export type Widths = {
  indent: number
  model: number
  sep: 0 | 1
  effort: number
  gap: number
  bar: number
  barSep: 0 | 1
  tokens: number
  cost: number
}

const MIN_GAP = 1
// The bar takes the room the rest leaves, from BAR_MAX down to BAR_MIN; the terminal draws it in
// ▰▱ glyphs counted as one column each, and barSep is the real space after it.
export const BAR_MAX = 16
export const BAR_MIN = 6
// "Son…": what is left of a model name before the bar, tokens and cost start to shrink.
const MODEL_FLOOR = 4

/**
 * The second line of a card. The bar grows up to BAR_MAX cells. Text shrinks one cell at a time and ends
 * in an ellipsis rather than leaving: the bar first, down to BAR_MIN, then the effort ("High", "Hi…", "…",
 * then only the model), the model down to "Son…", and last the bar below BAR_MIN, token and cost columns.
 * maxModel/maxEffort: longest model name / effort label (cells) among the rows drawn.
 */
export function fitRow(width: number, f: RowFields, maxModel: number, maxEffort: number, barMax: number | number[] = BAR_MAX): Widths {
  const w: Widths = {
    indent: 0,
    model: f.model ? maxModel : 0,
    sep: f.model && f.effort ? 1 : 0,
    effort: f.effort ? maxEffort : 0,
    gap: 0,
    bar: typeof barMax === 'number' ? barMax : (barMax[0] ?? BAR_MAX),
    barSep: 1,
    tokens: f.tokens ? 5 : 0,
    cost: 7,
  }
  if (!f.progress) {
    w.bar = 0
    w.barSep = 0
  }
  if (!f.cost) w.cost = 0

  const sum = () => w.indent + w.model + w.sep + w.effort + w.bar + w.barSep + w.tokens + w.cost
  // Sizes, largest first: the biggest one that still leaves a gap, else the smallest, shrunk below.
  if (typeof barMax !== 'number' && f.progress) {
    w.bar = barMax.find(size => ((w.bar = size), sum() + MIN_GAP <= width)) ?? (barMax[barMax.length - 1] ?? BAR_MAX)
  }
  while (sum() + MIN_GAP > width) {
    if (w.bar > BAR_MIN) w.bar--
    else if (w.effort > 1) w.effort--
    else if (w.effort === 1) {
      w.effort = 0
      w.sep = 0
    } else if (w.model > MODEL_FLOOR) w.model--
    else if (w.bar > 2) w.bar--
    else if (w.tokens > 2) w.tokens--
    else if (w.cost > 3) w.cost--
    else if (w.model > 1) w.model--
    else break
  }
  w.gap = Math.max(MIN_GAP, width - sum())
  return w
}

// The desktop's bar comes in three sizes, the biggest that still fits; below the smallest it shrinks as before.
export const DESKTOP_BARS = [30, 20, 12]
