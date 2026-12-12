export type Last = {
  /** When the latest main-thread request was sent (ms). The cache lifetime counts from here. */
  at: number
  ttl: '5m' | '1h'
  /** False until a response named the cache lifetime it wrote. */
  isTtlKnown: boolean
  model: string
  effort: string
  /** Input tokens the latest request carried (fresh + cache read + cache write). */
  ctx: number
}

export type Turn = {
  steps: number
  outTokens: number
  /** Rough size (chars / 4) of the visible reply text, the part of outTokens shown on screen. */
  shownTokens: number
  resultTokens: number
  usd: number | null
  model: string
  effort: string
}

export type ToolCost = {
  /** Output tokens of the step that made the call, split evenly across its calls. */
  gen: number
  /** Context growth after the call (its result), split evenly; null until the next request. */
  result: number | null
  /** How many calls shared this step. */
  shared: number
  usd: number | null
}

/** The account's limit windows as the last response reported them (0-100). */
export type Limits = { five: number | null; week: number | null }

/** Weekly-limit percentage points, attributed by who was running when the meter moved. */
export type Ledger = {
  /** The window's reset time (ISO); a new value starts a new week. */
  week: string
  /** The last weekly percentage seen. */
  last: number
  byProject: Record<string, number>
  /** Keyed "Sonnet 5.5 / Medium". */
  byModel: Record<string, number>
  /** Date (YYYY-MM-DD) to project to points. */
  byDay: Record<string, Record<string, number>>
}

declare module 'claude-code' {
  interface PluginState {
    'usage-dashboard': {
      last: Last | null
      turn: Turn | null
      tools: Record<string, ToolCost>
      limits: Limits | null
      ledger: Ledger | null
      isWeeklyHidden: boolean
    }
  }
}
