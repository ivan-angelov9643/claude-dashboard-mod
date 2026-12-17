import type { Last, Turn } from '../../types'

// What the band last drew about the main reply, kept in `$.store` so a new session starts with it.
export type Seen = { last: Last | null; turn: Turn | null }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const nums = (o: Record<string, unknown>, keys: string[]) => keys.every(key => typeof o[key] === 'number')
const strs = (o: Record<string, unknown>, keys: string[]) => keys.every(key => typeof o[key] === 'string')

// A stored value of an older or broken shape reads as nothing.
export const readSeen = (raw: unknown): Seen => {
  const o = isObject(raw) ? raw : {}
  const l = o.last
  const t = o.turn
  return {
    last:
      isObject(l) && nums(l, ['at', 'ctx']) && strs(l, ['model', 'effort']) && (l.ttl === '1h' || l.ttl === '5m')
        ? { ...(l as Last), isTtlKnown: l.isTtlKnown === true }
        : null,
    turn:
      isObject(t) &&
      nums(t, ['steps', 'outTokens', 'resultTokens']) &&
      strs(t, ['model', 'effort']) &&
      (t.usd === null || typeof t.usd === 'number')
        ? { ...(t as Turn), shownTokens: typeof t.shownTokens === 'number' ? t.shownTokens : 0 }
        : null,
  }
}
