import { expect, test } from 'claude-code/testing'

import { cacheView, type CacheIn } from './cache'

const opus = { in: 4, out: 20, read: 0.05 }
const base: CacheIn = { isWarm: true, expiresAt: 252_000, ttl: '1h', ctxTokens: 206_000, baseTokens: 30_000, price: opus }

test('warm cache shows the countdown and rewrite vs read cost', () => {
  const v = cacheView(base, 0)
  expect(v.warm).toBe(true)
  expect(v.timer).toBe('🔥 4:12/1h')
  // rewrite 206k * 4 * 2 / 1e6 = 1.648; read 206k * 4 * 0.05 / 1e6 = 0.0412
  expect(v.price).toBe('$1.65 → $0.04')
})

test('a 5m ttl rewrites at 1.25x', () => {
  expect(cacheView({ ...base, ttl: '5m' }, 0).price).toBe('$1.03 → $0.04')
})

test('cold cache shows the cold timer and the new-chat alternative', () => {
  const v = cacheView({ ...base, isWarm: false }, 0)
  expect(v.warm).toBe(false)
  expect(v.timer).toBe('🧊 cold')
  expect(v.price).toBe('$1.65/206k · new chat $0.24/30k')
})

test('no price gives empty price text', () => {
  expect(cacheView({ ...base, price: null }, 0).price).toBe('')
  expect(cacheView({ ...base, isWarm: false, price: null }, 0).price).toBe('')
})

test('warm without expiry or past expiry clamps the timer to 0:00', () => {
  expect(cacheView({ ...base, expiresAt: undefined }, 0).timer).toBe('🔥 0:00/1h')
  expect(cacheView(base, 300_000).timer).toBe('🔥 0:00/1h')
})
