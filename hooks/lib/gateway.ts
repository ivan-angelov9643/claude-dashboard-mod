// The AI gateway's usage route, as the claude-status plugin calls it: port 4000 is the gateway,
// and every failure gives null.

export type Fetch = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; text: string }>

type DayDto = { date?: string; models?: { model?: unknown; costUsd?: number | null }[]; dailyCapUsd?: number | null }

export type Day = { usd: number; capUsd?: number }

const AUTHORITY = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)/i
const PORT = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#\s]*@)?(?:\[[^\]\s]*\]|[^:/?#\s]+):(\d+)(?=[/?#]|$)/i

// True when ANTHROPIC_BASE_URL points at the gateway.
export const isGateway = (baseUrl: string | undefined): boolean => {
  const port = PORT.exec(baseUrl?.trim() ?? '')?.[1]
  return port !== undefined && Number(port) === 4000
}

// Sum of the priced models. A model listed twice in different case counts once, the last one.
export function dayTotal(day: DayDto): number {
  const byModel = new Map<string, number>()
  for (const m of day.models ?? []) if (typeof m.model === 'string') byModel.set(m.model.toLowerCase(), m.costUsd ?? 0)
  let total = 0
  for (const cost of byModel.values()) total += cost
  return total
}

const utc = (date: Date) => date.toISOString().slice(0, 19)

// Today's spend (UTC day) across every session, and the daily cap when the gateway sends one.
export async function fetchDay(baseUrl: string, authToken: string | undefined, fetch: Fetch, now: Date): Promise<Day | null> {
  const match = AUTHORITY.exec(baseUrl.trim())
  if (!match) return null
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  // Resolved like a relative URL against the base.
  const path = match[2] || '/'
  const url = `${match[1]}${path.slice(0, path.lastIndexOf('/') + 1)}usage?from=${utc(from)}Z&to=${utc(now)}Z`
  try {
    const res = await fetch(url, { headers: authToken ? { Authorization: `Bearer ${authToken}` } : {} })
    if (!res.ok) return null
    const days = JSON.parse(res.text) as DayDto[]
    if (!Array.isArray(days)) return null
    const today = days[0]
    if (!today) return { usd: 0 }
    const cap = today.dailyCapUsd
    return { usd: dayTotal(today), ...(typeof cap === 'number' ? { capUsd: cap } : {}) }
  } catch {
    return null
  }
}
