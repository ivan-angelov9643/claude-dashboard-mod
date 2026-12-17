import { k, mmss, usd } from './format'
import type { Price } from './price'

export type CacheIn = {
  isWarm: boolean
  expiresAt?: number
  ttl: '5m' | '1h'
  ctxTokens: number
  baseTokens: number
  price: Price | null
}

export function cacheView(c: CacheIn, now: number): { warm: boolean; timer: string; price: string } {
  const timer = c.isWarm ? `🔥 ${mmss((c.expiresAt ?? now) - now)}/${c.ttl}` : '🧊 cold'
  if (!c.price) return { warm: c.isWarm, timer, price: '' }
  const write = (tokens: number) => (tokens * c.price!.in * (c.ttl === '1h' ? 2 : 1.25)) / 1e6
  const price = c.isWarm
    ? `${usd(write(c.ctxTokens))} → ${usd((c.ctxTokens * c.price.in * c.price.read) / 1e6)}`
    : `${usd(write(c.ctxTokens))}/${k(c.ctxTokens)} · new chat ${usd(write(c.baseTokens))}/${k(c.baseTokens)}`
  return { warm: c.isWarm, timer, price }
}
