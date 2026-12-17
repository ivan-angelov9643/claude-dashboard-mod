import { counts, stateOf } from './agents'
import type { AgentRec, Agents, AgentState } from './agents'
import { mmss, usd } from './format'
import type { AlertKind, Settings } from './settings'

export type Alert = { kind: AlertKind; text: string; ding: boolean }

const DING: Record<AlertKind, boolean> = {
  reply: true,
  agentDone: true,
  agentFailed: true,
  needs: true,
  stuck: false,
  allDone: true,
  stopped: false,
}

const ACTIVE: AgentState[] = ['running', 'waiting', 'stuck']
const ENDED: AgentState[] = ['done', 'failed', 'stopped']

const make = (kind: AlertKind, text: string, s: Settings): Alert[] =>
  s.alerts[kind] ? [{ kind, text, ding: DING[kind] && s.ding }] : []

function forState(r: AgentRec, state: AgentState, now: number, s: Settings): Alert[] {
  switch (state) {
    case 'done':
      return make('agentDone', `✅ ${r.title} · ${usd(r.usd)} · ${mmss((r.endedAt ?? now) - r.startedAt)}`, s)
    case 'failed':
      return make('agentFailed', `❌ ${r.title} failed`, s)
    case 'waiting':
      // tool.call fires before the permission check, so the last tool is the one asked about.
      return make('needs', `✋ ${r.title} needs permission${r.lastTool ? `: ${r.lastTool.name}` : ''}`, s)
    case 'stuck':
      return make('stuck', `⚠️ ${r.title} stuck 90 s`, s)
    case 'stopped':
      return make('stopped', `⏹️ ${r.title} stopped`, s)
    default:
      return []
  }
}

// An agent missing from `prev` is only a baseline: after a reload every old agent would toast.
export function agentAlerts(prev: Record<string, AgentState>, a: Agents, now: number, s: Settings): Alert[] {
  const out: Alert[] = []
  // A teammate going idle between rounds is not the end of the work: an agent must have ended.
  let hasEnded = false
  for (const r of Object.values(a)) {
    const was = prev[r.id]
    const state = stateOf(r, now, a)
    if (was !== undefined && was !== state) out.push(...forState(r, state, now, s))
    if (was !== undefined && ACTIVE.includes(was) && ENDED.includes(state)) hasEnded = true
  }
  const c = counts(a, now)
  if (hasEnded && c.running + c.waiting + c.stuck === 0) out.push(...make('allDone', `🎉 All agents done · ${usd(c.usd)}`, s))
  return out
}

export function replyAlert(steps: number, usdTotal: number | null, s: Settings): Alert | null {
  const cost = usdTotal === null ? '' : ` · 💰 ${usd(usdTotal)}`
  return make('reply', `✅ Claude replied · 🔁 ${steps}${cost}`, s)[0] ?? null
}
