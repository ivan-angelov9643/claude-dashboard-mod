import { expect, test } from 'claude-code/testing'

import { readSeen } from './seen'

const last = { at: 5, ttl: '1h', isTtlKnown: true, model: 'claude-sonnet-5-5', effort: 'medium', ctx: 9000 }
const turn = { steps: 3, outTokens: 100, shownTokens: 20, resultTokens: 50, usd: 0.5, model: 'claude-sonnet-5-5', effort: 'medium' }

test('readSeen keeps a stored last and turn', () => {
  expect(readSeen({ last, turn })).toEqual({ last, turn })
})

test('readSeen reads nothing, or a broken shape, as null', () => {
  expect(readSeen(undefined)).toEqual({ last: null, turn: null })
  expect(readSeen('x')).toEqual({ last: null, turn: null })
  expect(readSeen({ last: { ...last, ttl: '2h' }, turn: { ...turn, steps: '3' } })).toEqual({ last: null, turn: null })
})

test('readSeen fills the fields an older shape lacked', () => {
  const { shownTokens: _s, ...old } = turn
  const { isTtlKnown: _i, ...oldLast } = last
  expect(readSeen({ last: oldLast, turn: old })).toEqual({
    last: { ...last, isTtlKnown: false },
    turn: { ...turn, shownTokens: 0 },
  })
})
