import { expect, test } from 'claude-code/testing'
import type { TurnUsage } from 'claude-code'

import { priceOf, stepUsd, totalIn } from './price'

const usage = (u: Partial<TurnUsage>) =>
  ({
    model: 'claude-opus-5-5',
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    ...u,
  }) as TurnUsage

test('priceOf picks the most specific row', () => {
  expect(priceOf('claude-opus-5-5')).toMatchObject({ in: 4, out: 20, read: 0.05 })
  expect(priceOf('claude-opus-5-1')).toMatchObject({ in: 5, out: 25 })
  expect(priceOf('gpt-x')).toBeNull()
})

test('totalIn adds fresh, read and written input', () => {
  expect(totalIn(usage({ input_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: 300 }))).toBe(321)
})

test('stepUsd charges each token class at list price', () => {
  // opus-5-5: in 4, out 20, read 0.05. Per million tokens:
  // 1M fresh = 4, 1M 5m write = 4*1.25 = 5, 1M 1h write = 8, 1M read = 0.2, 1M out = 20
  const p = priceOf('claude-opus-5-5')!
  expect(
    stepUsd(
      usage({
        input_tokens: 1e6,
        output_tokens: 1e6,
        cache_read_input_tokens: 1e6,
        cache_creation_input_tokens: 2e6,
        ephemeral_5m_input_tokens: 1e6,
        ephemeral_1h_input_tokens: 1e6,
      }),
      p,
    ),
  ).toBe(37.2)
})

test('stepUsd treats unsplit cache writes as 5m', () => {
  const p = priceOf('claude-opus-5-5')!
  expect(stepUsd(usage({ cache_creation_input_tokens: 1e6 }), p)).toBe(5)
})
