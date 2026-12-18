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

export type AgentState = 'running' | 'waiting' | 'stuck' | 'done' | 'failed' | 'stopped' | 'idle'

/** One agent of this chat. The contract may not import, so hooks/lib/agents.ts holds the same shape. */
export type AgentRec = {
  id: string
  parentId?: string
  title: string
  type: string
  kind: 'subagent' | 'background' | 'workflow' | 'teammate'
  model?: string
  effort?: string
  workflow?: string
  promptIndex: number
  startedAt: number
  endedAt?: number
  lastStepAt: number
  /** Raw engine status, AgentInfo.status. */
  status: string
  steps: number
  tokens: number
  usd: number
  plan?: { done: number; total: number; step?: string }
  lastTool?: { name: string; summary: string }
  /** Tool calls begun and not yet answered: a long one is work, not a stall. */
  openTools?: number
  /** A model request of this agent is in flight: a long response is work, not a stall. */
  inRequest?: boolean
  needs?: string
  answer?: string
  failed?: boolean
  stopRequested?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'dashboard': {
      last: Last | null
      turn: Turn | null
      /** The previous prompt's turn, drawn until the next prompt takes its first step. */
      lastTurn: Turn | null
      tools: Record<string, ToolCost>
      limits: Limits | null
      ledger: Ledger | null
      /** The session-cost line above the band, shown while a cache figure was last pressed on. */
      isHintShown: boolean
      /** The settings pane's open tab. */
      settingsTab: 'band' | 'rows' | 'behavior'
      /** The last effort level a main request carried; it stays when the model changes. */
      lastEffort: string | null
      /** The band widget picked in the settings pane, for its move buttons. */
      pickedWidget: string | null
      /** The agent-card field picked on the settings pane's Rows tab. */
      pickedField: string | null
      /** The settings being edited in the settings pane (the Settings shape of hooks/lib/settings.ts), null until a change; Save writes it to the store. */
      settingsDraft: Record<string, unknown> | null
      /** Every agent of this chat, by id: spawned, listed by the engine, or both. */
      agents: Record<string, AgentRec>
      /** The state each agent was last alerted at, by id. */
      agentStates: Record<string, AgentState>
      /** Input tokens of the session's first main-thread step: what a fresh chat starts with. */
      baseTokens: number | null
      /** Dollars the prompt cache saved this session: cache reads at the cache-hit rate against fresh input. */
      cacheSaved: number
      /** How many prompts this chat has seen: it numbers the prompt groups, and AgentRec.promptIndex is one of them. */
      promptCount: number
      /** When the 12 h agent cleanup last ran; null before the first activity of the chat. */
      lastPrune: number | null
      /** The newest 50 prompts, by promptCount as a string: the first line shown on a group header, and when it was sent. */
      prompts: Record<string, { text: string; at: number }>
      /** The AI gateway's spend today (usd, null when it did not answer) with its daily cap, and when it was asked (ms); drawing asks again after a minute. */
      dayCost: { at: number; usd: number | null; capUsd?: number } | null
      /** The plan the main chat reported with agent_progress, and when; the band's plan bar reads it. */
      mainPlan: { done: number; total: number; step?: string; at: number } | null
    }
  }
}
