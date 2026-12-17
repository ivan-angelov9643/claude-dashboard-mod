import type { AgentInfo, TurnUsage } from 'claude-code'

import { priceOf, stepUsd } from './price'

export type AgentKind = 'subagent' | 'background' | 'workflow' | 'teammate'
export type AgentState = 'running' | 'waiting' | 'stuck' | 'done' | 'failed' | 'stopped' | 'idle'
export type AgentRec = {
  id: string
  parentId?: string
  title: string
  type: string
  kind: AgentKind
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
export type Agents = Record<string, AgentRec>

export const STUCK_MS = 90_000
const ENDED = ['completed', 'failed', 'killed']

const patch = (a: Agents, id: string, f: (r: AgentRec) => Partial<AgentRec>): Agents =>
  a[id] ? { ...a, [id]: { ...a[id], ...f(a[id]) } } : a

export function onSpawn(
  a: Agents,
  x: {
    id: string
    parentId?: string
    title: string
    type: string
    kind: AgentKind
    model?: string
    effort?: string
    workflow?: string
    promptIndex: number
    now: number
  },
): Agents {
  const { now, ...rest } = x
  const known = a[x.id]
  if (known) {
    // The list or an event got here first: its sums stay, the spawn's own fields fill in.
    const given = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
    return { ...a, [x.id]: { ...known, ...given } }
  }
  return {
    ...a,
    [x.id]: { ...rest, startedAt: now, lastStepAt: now, status: 'running', steps: 0, tokens: 0, usd: 0 },
  }
}

export const onStep = (
  a: Agents,
  id: string,
  usage: TurnUsage,
  model: string,
  now: number,
  effort?: string,
): Agents =>
  patch(a, id, (r) => {
    const p = priceOf(model)
    return {
      // The model that answered and the effort the request carried beat the spawn's guess.
      model,
      effort: effort ?? r.effort,
      // A new request means the tool calls before it have all answered.
      openTools: 0,
      steps: r.steps + 1,
      tokens: r.tokens + usage.output_tokens,
      usd: r.usd + (p ? stepUsd(usage, p) : 0),
      lastStepAt: now,
    }
  })

export const onRequest = (a: Agents, id: string): Agents => patch(a, id, () => ({ inRequest: true }))

export const onRequestEnd = (a: Agents, id: string, now: number): Agents =>
  patch(a, id, () => ({ inRequest: false, lastStepAt: now }))

export const onTool = (a: Agents, id: string, name: string, summary: string): Agents =>
  patch(a, id, r => ({ lastTool: { name, summary }, openTools: (r.openTools ?? 0) + 1 }))

// A returning call is progress: lastStepAt moves so a long tool is not a stall right after it.
export const onToolDone = (a: Agents, id: string, now: number): Agents =>
  patch(a, id, r => ({ openTools: Math.max(0, (r.openTools ?? 0) - 1), lastStepAt: now }))

export const onPlan = (a: Agents, id: string, plan: { done: number; total: number; step?: string }): Agents =>
  patch(a, id, () => ({ plan }))

// An interrupted turn (Esc) ends as stopped, which stateOf reads from stopRequested.
export const onEnd = (
  a: Agents,
  id: string,
  x: { answer?: string; failed: boolean; isStopped?: boolean; now: number },
): Agents =>
  patch(a, id, r => ({
    endedAt: x.now,
    openTools: 0,
    inRequest: false,
    answer: x.answer,
    failed: x.failed,
    stopRequested: x.isStopped ? true : r.stopRequested,
  }))

export function mergeList(a: Agents, list: AgentInfo[], now: number): Agents {
  const out = { ...a }
  for (const i of list) {
    const known = out[i.id]
    const ended = ENDED.includes(i.status)
    // The engine has no field for what a waiting agent asks, so its first label line stands in.
    const needs = i.status === 'waiting' ? (i.label.split('\n')[0] ?? '').trim() : undefined
    const base: AgentRec = known ?? {
      id: i.id,
      parentId: i.parentId,
      title: i.description,
      type: i.type,
      kind: i.kind === 'in_process_teammate' ? 'teammate' : 'subagent',
      promptIndex: (i.parentId === undefined ? undefined : out[i.parentId]?.promptIndex) ?? 0,
      startedAt: i.startTime,
      lastStepAt: now,
      status: i.status,
      steps: 0,
      // Output only, the scale onStep counts; tokenCount and tokenSamples also hold input.
      tokens: (i.usage ?? []).reduce((n, u) => n + u.output_tokens, 0),
      usd: i.cost?.usd ?? 0,
    }
    // What the request carried says more than the agent's setting, which is often absent.
    const effort = i.lastRequest?.effort ?? i.effort
    out[i.id] = {
      ...base,
      model: i.lastRequest?.model ?? i.model ?? base.model,
      effort: effort === undefined ? base.effort : String(effort),
      status: i.status,
      needs,
      // The list is the live truth: an agent it reports active again (a resume, a teammate
      // between turns) is no longer ended.
      endedAt: ended ? (base.endedAt ?? now) : undefined,
      failed: i.status === 'failed' ? true : ended ? base.failed : undefined,
      // Kept while the agent is active: the person asked, and the agent has not ended yet.
      stopRequested: i.status === 'killed' ? true : base.stopRequested,
    }
  }
  return out
}

// With the whole set given, a live child agent also counts as work.
export function stateOf(r: AgentRec, now: number, all?: Agents): AgentState {
  const ended = r.endedAt !== undefined
  if (r.stopRequested && ended) return 'stopped'
  if (r.failed) return 'failed'
  if (ended) return 'done'
  if (r.status === 'waiting' || r.needs) return 'waiting'
  if (r.status === 'idle') return 'idle'
  if (now - r.lastStepAt <= STUCK_MS || (r.openTools ?? 0) > 0 || r.inRequest) return 'running'
  const hasLiveChild = all !== undefined && Object.values(all).some(c => c.parentId === r.id && c.endedAt === undefined)
  return hasLiveChild ? 'running' : 'stuck'
}

export function counts(a: Agents, now = Date.now()): Record<AgentState, number> & { usd: number; tokens: number } {
  const c = { running: 0, waiting: 0, stuck: 0, done: 0, failed: 0, stopped: 0, idle: 0, usd: 0, tokens: 0 }
  for (const r of Object.values(a)) {
    c[stateOf(r, now, a)]++
    c.usd += r.usd
    c.tokens += r.tokens
  }
  return c
}

export const LINGER_MS = 300_000
export type PromptGroup = { promptIndex: number; agents: Agents; isLive: boolean; endedAt?: number }

// One group per prompt, newest first. A group ends when its last agent does.
export function promptGroups(a: Agents): PromptGroup[] {
  const by = new Map<number, Agents>()
  for (const r of Object.values(a)) by.set(r.promptIndex, { ...by.get(r.promptIndex), [r.id]: r })
  return [...by.entries()]
    .sort(([x], [y]) => y - x)
    .map(([promptIndex, agents]) => {
      const recs = Object.values(agents)
      const isLive = recs.some(r => r.endedAt === undefined)
      const endedAt = isLive ? undefined : Math.max(...recs.map(r => r.endedAt ?? 0))
      return { promptIndex, agents, isLive, endedAt }
    })
}

export const isRecent = (g: PromptGroup, now: number): boolean => g.isLive || now - (g.endedAt ?? 0) <= LINGER_MS

export const recentAgents = (a: Agents, now: number): Agents =>
  Object.assign({}, ...promptGroups(a).filter(g => isRecent(g, now)).map(g => g.agents))

export const KEEP_MS = 12 * 3_600_000

// Whole groups go, so a live group never loses an agent that ended long ago.
export const prune = (a: Agents, now: number): Agents =>
  Object.assign({}, ...promptGroups(a).filter(g => g.isLive || now - (g.endedAt ?? 0) <= KEEP_MS).map(g => g.agents))

export type TreeItem = { rec: AgentRec; depth: number }

const FILTERS: Record<'running' | 'failed' | 'finished', AgentState[]> = {
  running: ['running', 'waiting', 'stuck'],
  failed: ['failed'],
  finished: ['done', 'stopped'],
}

export function tree(
  a: Agents,
  o: {
    filter: 'all' | 'running' | 'failed' | 'finished'
    sort: 'started' | 'cost' | 'tokens' | 'elapsed'
    promptIndex?: number
  },
  now: number,
): TreeItem[] {
  const shown = Object.values(a).filter(
    (r) =>
      (o.promptIndex === undefined || r.promptIndex === o.promptIndex) &&
      (o.filter === 'all' || FILTERS[o.filter].includes(stateOf(r, now, a))),
  )
  const ids = new Set(shown.map((r) => r.id))
  const key = {
    started: (r: AgentRec) => r.startedAt,
    cost: (r: AgentRec) => -r.usd,
    tokens: (r: AgentRec) => -r.tokens,
    elapsed: (r: AgentRec) => -((r.endedAt ?? now) - r.startedAt),
  }[o.sort]
  const sorted = [...shown].sort((x, y) => key(x) - key(y))
  const kids = new Map<string | undefined, AgentRec[]>()
  for (const r of sorted) {
    const parent = r.parentId !== undefined && r.parentId !== r.id && ids.has(r.parentId) ? r.parentId : undefined
    kids.set(parent, [...(kids.get(parent) ?? []), r])
  }
  const out: TreeItem[] = []
  const seen = new Set<string>()
  const walk = (parent: string | undefined, depth: number) => {
    for (const rec of kids.get(parent) ?? []) {
      if (seen.has(rec.id)) continue
      seen.add(rec.id)
      out.push({ rec, depth })
      walk(rec.id, depth + 1)
    }
  }
  walk(undefined, 0)
  return out
}
