import type { TurnUsage } from 'claude-code'

// API list prices, USD per million tokens. `read` is the cache-hit multiplier of the
// input price (0.1 on most models). Source: platform.claude.com pricing page, 2026-12-02.
// A model that matches nothing shows tokens only, no dollars.
export type Price = { in: number; out: number; read: number }
export const PRICES: [RegExp, Price][] = [
  [/(fable|mythos)-5-2/, { in: 8, out: 40, read: 0.025 }],
  [/(fable|mythos)-5-1/, { in: 10, out: 50, read: 0.025 }],
  [/(fable|mythos)-5/, { in: 10, out: 50, read: 0.1 }],
  [/opus-5-5/, { in: 4, out: 20, read: 0.05 }],
  [/opus-5|opus-4-[5-8]/, { in: 5, out: 25, read: 0.1 }],
  [/opus-4/, { in: 15, out: 75, read: 0.1 }],
  [/sonnet-5-5/, { in: 2, out: 10, read: 0.05 }],
  [/sonnet-5/, { in: 2, out: 10, read: 0.1 }],
  [/sonnet-4/, { in: 3, out: 15, read: 0.1 }],
  [/haiku-5-5/, { in: 0.1, out: 0.5, read: 0.1 }],
  [/haiku-4/, { in: 1, out: 5, read: 0.1 }],
]

export const priceOf = (model: string): Price | null =>
  PRICES.find(([re]) => re.test(model))?.[1] ?? null

export const totalIn = (u: TurnUsage) =>
  u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens

// What one API response cost at list price: fresh input, cache writes (1.25x for 5m,
// 2x for 1h), cache reads, output.
export const stepUsd = (u: TurnUsage, p: Price): number => {
  const c1 = u.ephemeral_1h_input_tokens ?? 0
  const c5 = u.ephemeral_5m_input_tokens ?? Math.max(0, u.cache_creation_input_tokens - c1)
  return (
    (u.input_tokens * p.in +
      c5 * p.in * 1.25 +
      c1 * p.in * 2 +
      u.cache_read_input_tokens * p.in * p.read +
      u.output_tokens * p.out) /
    1e6
  )
}
