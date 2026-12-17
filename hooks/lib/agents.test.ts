import type { AgentInfo, TurnUsage } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import {
  counts,
  isRecent,
  KEEP_MS,
  LINGER_MS,
  mergeList,
  onEnd,
  onPlan,
  onRequest,
  onRequestEnd,
  onSpawn,
  onStep,
  onTool,
  onToolDone,
  promptGroups,
  prune,
  recentAgents,
  stateOf,
  STUCK_MS,
  tree,
} from './agents'
import type { AgentRec, Agents } from './agents'
import { priceOf, stepUsd } from './price'

const usage = (input: number, output: number): TurnUsage => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  model: 'claude-sonnet-4-5',
})

const spawn = (a: Agents, id: string, o: Partial<Parameters<typeof onSpawn>[1]> = {}, now = 1000) =>
  onSpawn(a, { id, title: id, type: 'general-purpose', kind: 'subagent', promptIndex: 0, now, ...o })

const rec = (a: Agents, id: string): AgentRec => {
  const r = a[id]
  if (!r) throw new Error(`no agent ${id}`)
  return r
}

const info = (o: Partial<AgentInfo>): AgentInfo => ({
  id: 'x',
  description: 'Find the bug',
  type: 'Explore',
  status: 'running',
  kind: 'local_agent',
  taskStatus: 'running',
  label: 'Find the bug',
  startTime: 500,
  cwd: '.',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: false,
  ...o,
})

test('spawn, two steps and end add up', () => {
  let a = spawn({}, 'a', { model: 'claude-sonnet-4-5' })
  a = onStep(a, 'a', usage(1000, 200), 'claude-sonnet-4-5', 2000)
  a = onStep(a, 'a', usage(2000, 300), 'claude-sonnet-4-5', 3000)
  a = onEnd(a, 'a', { answer: 'ok', failed: false, now: 4000 })
  const p = priceOf('claude-sonnet-4-5')!
  expect(rec(a, 'a').steps).toBe(2)
  expect(rec(a, 'a').tokens).toBe(500)
  expect(rec(a, 'a').usd).toBe(stepUsd(usage(1000, 200), p) + stepUsd(usage(2000, 300), p))
  expect(rec(a, 'a').lastStepAt).toBe(3000)
  expect(rec(a, 'a').answer).toBe('ok')
  expect(stateOf(rec(a, 'a'), 5000)).toBe('done')
})

test('a model with no price adds tokens but no dollars', () => {
  const a = onStep(spawn({}, 'a'), 'a', usage(10, 20), 'some-new-model', 2000)
  expect(rec(a, 'a').tokens).toBe(20)
  expect(rec(a, 'a').usd).toBe(0)
})

test('reducers ignore an unknown id and do not mutate', () => {
  const a = spawn({}, 'a')
  expect(onStep(a, 'zz', usage(1, 1), 'm', 1)).toEqual(a)
  const b = onTool(a, 'a', 'Read', 'file.ts')
  expect(rec(a, 'a').lastTool).toBeUndefined()
  expect(rec(b, 'a').lastTool).toEqual({ name: 'Read', summary: 'file.ts' })
  expect(rec(onPlan(b, 'a', { done: 1, total: 3, step: 'x' }), 'a').plan).toEqual({ done: 1, total: 3, step: 'x' })
  expect(onEnd(a, 'zz', { failed: true, now: 1 })).toEqual(a)
})

test('stateOf follows the rule order', () => {
  const r = rec(spawn({}, 'a'), 'a')
  expect(stateOf(r, r.lastStepAt + STUCK_MS)).toBe('running')
  expect(stateOf(r, r.lastStepAt + STUCK_MS + 1)).toBe('stuck')
  expect(stateOf({ ...r, needs: 'Bash' }, r.lastStepAt)).toBe('waiting')
  expect(stateOf({ ...r, status: 'waiting' }, r.lastStepAt)).toBe('waiting')
  expect(stateOf({ ...r, status: 'idle' }, r.lastStepAt + 10 * STUCK_MS)).toBe('idle')
  expect(stateOf({ ...r, endedAt: 2000, failed: true }, 3000)).toBe('failed')
  expect(stateOf({ ...r, endedAt: 2000 }, 3000)).toBe('done')
  expect(stateOf({ ...r, endedAt: 2000, stopRequested: true, failed: true }, 3000)).toBe('stopped')
  expect(stateOf({ ...r, stopRequested: true }, r.lastStepAt)).toBe('running')
  expect(stateOf({ ...r, endedAt: 2000, needs: 'x' }, 3000)).toBe('done')
})

test('mergeList adds an unknown agent from the list alone', () => {
  const a = mergeList({}, [info({ id: 'u', parentId: 'p', tokenCount: 40, tokenSamples: [1, 2, 3] })], 9000)
  expect(rec(a, 'u').title).toBe('Find the bug')
  expect(rec(a, 'u').type).toBe('Explore')
  expect(rec(a, 'u').model).toBeUndefined()
  expect(rec(a, 'u').parentId).toBe('p')
  expect(rec(a, 'u').kind).toBe('subagent')
  expect(rec(a, 'u').startedAt).toBe(500)
  expect(stateOf(rec(a, 'u'), 9000)).toBe('running')
})

test('mergeList seeds a list-only agent with output tokens and cost', () => {
  const a = mergeList({}, [
    info({
      id: 'u',
      tokenCount: 9000,
      tokenSamples: [100, 9000],
      usage: [usage(5000, 300), usage(100, 40)],
      cost: { usd: 0.42 },
    }),
  ], 9000)
  expect(rec(a, 'u').tokens).toBe(340)
  expect(rec(a, 'u').usd).toBe(0.42)
  const bare = mergeList({}, [info({ id: 'b', tokenCount: 50 })], 9000)
  expect(rec(bare, 'b').tokens).toBe(0)
  expect(rec(bare, 'b').usd).toBe(0)
})

test('mergeList brings an ended agent back when the list reports it active', () => {
  let a = spawn({}, 'a')
  a = onEnd(a, 'a', { answer: 'x', failed: true, now: 2000 })
  a = mergeList(a, [info({ id: 'a', status: 'running' })], 3000)
  expect(rec(a, 'a').endedAt).toBeUndefined()
  expect(stateOf(rec(a, 'a'), 3000)).toBe('running')
  a = mergeList(a, [info({ id: 'a', status: 'killed' })], 4000)
  expect(stateOf(rec(a, 'a'), 4000)).toBe('stopped')
  a = mergeList(a, [info({ id: 'a', status: 'running' })], 5000)
  expect(stateOf(rec(a, 'a'), 5000)).toBe('running')
})

test('a teammate that ended a turn reads idle once the list says idle', () => {
  let a = spawn({}, 't', { kind: 'teammate' })
  a = onEnd(a, 't', { failed: false, now: 2000 })
  expect(stateOf(rec(a, 't'), 3000)).toBe('done')
  a = mergeList(a, [info({ id: 't', status: 'idle', kind: 'in_process_teammate' })], 3000)
  expect(stateOf(rec(a, 't'), 3000)).toBe('idle')
})

test('mergeList updates a known agent without touching its sums', () => {
  let a = spawn({}, 'a')
  a = onStep(a, 'a', usage(1000, 200), 'claude-sonnet-4-5', 2000)
  a = mergeList(a, [info({ id: 'a', status: 'waiting', label: 'Needs approval\nfor Bash', tokenCount: 99 })], 3000)
  expect(rec(a, 'a').steps).toBe(1)
  expect(rec(a, 'a').tokens).toBe(200)
  expect(rec(a, 'a').needs).toBe('Needs approval')
  expect(stateOf(rec(a, 'a'), 3000)).toBe('waiting')
  a = mergeList(a, [info({ id: 'a', status: 'running' })], 4000)
  expect(rec(a, 'a').needs).toBeUndefined()
  a = mergeList(a, [info({ id: 'a', status: 'completed' })], 5000)
  expect(rec(a, 'a').endedAt).toBe(5000)
  expect(stateOf(rec(a, 'a'), 6000)).toBe('done')
  a = mergeList(a, [info({ id: 'a', status: 'completed' })], 7000)
  expect(rec(a, 'a').endedAt).toBe(5000)
})

test('mergeList keeps the stop request while the list still reports the agent active', () => {
  let a = spawn({}, 'a', { kind: 'background' })
  a = { ...a, a: { ...rec(a, 'a'), stopRequested: true } }
  a = mergeList(a, [info({ id: 'a', status: 'running' })], 3000)
  expect(rec(a, 'a').stopRequested).toBe(true)
  expect(rec(a, 'a').endedAt).toBeUndefined()
  a = mergeList(a, [info({ id: 'a', status: 'completed' })], 4000)
  expect(stateOf(rec(a, 'a'), 5000)).toBe('stopped')
})

test('onSpawn merges into a record the list or an event made first', () => {
  let a = mergeList({}, [info({ id: 'a', status: 'running', startTime: 300, description: 'From list' })], 400)
  a = { ...a, a: { ...rec(a, 'a'), steps: 2, tokens: 50, usd: 0.1, plan: { done: 1, total: 2 } } }
  a = spawn(a, 'a', { title: 'From spawn', model: 'claude-sonnet-4-5', effort: undefined, promptIndex: 3 }, 1000)
  const r = rec(a, 'a')
  expect(r.title).toBe('From spawn')
  expect(r.model).toBe('claude-sonnet-4-5')
  expect(r.promptIndex).toBe(3)
  expect(r.startedAt).toBe(300)
  expect(r.steps).toBe(2)
  expect(r.tokens).toBe(50)
  expect(r.usd).toBe(0.1)
  expect(r.plan).toEqual({ done: 1, total: 2 })
})

test('an agent whose turn was interrupted ends as stopped, not done', () => {
  let a = spawn({}, 'a')
  a = onEnd(a, 'a', { answer: '', failed: false, isStopped: true, now: 2000 })
  expect(stateOf(rec(a, 'a'), 3000)).toBe('stopped')
})

test('mergeList maps failed, killed and teammate idle', () => {
  const a = mergeList({}, [
    info({ id: 'f', status: 'failed' }),
    info({ id: 'k', status: 'killed' }),
    info({ id: 't', status: 'idle', kind: 'in_process_teammate' }),
  ], 100)
  expect(stateOf(rec(a, 'f'), 100)).toBe('failed')
  expect(stateOf(rec(a, 'k'), 100)).toBe('stopped')
  expect(rec(a, 't').kind).toBe('teammate')
  expect(stateOf(rec(a, 't'), 100)).toBe('idle')
})

test('counts over a mix', () => {
  let a = spawn({}, 'run')
  a = spawn(a, 'stuck', {}, 0)
  a = spawn(a, 'done')
  a = spawn(a, 'bad')
  a = spawn(a, 'wait')
  a = onEnd(a, 'done', { failed: false, now: 1500 })
  a = onEnd(a, 'bad', { failed: true, now: 1500 })
  a = onStep(a, 'run', usage(1000, 100), 'claude-sonnet-4-5', 100_000)
  a = onStep(a, 'done', usage(0, 50), 'claude-sonnet-4-5', 1200)
  a = { ...a, wait: { ...rec(a, 'wait'), needs: 'x', lastStepAt: 100_000 }, stuck: { ...rec(a, 'stuck'), lastStepAt: 0 } }
  const c = counts(a, 100_000)
  expect(c).toMatchObject({ running: 1, waiting: 1, stuck: 1, done: 1, failed: 1, stopped: 0, idle: 0, tokens: 150 })
  expect(c.usd).toBe(rec(a, 'run').usd + rec(a, 'done').usd)
})

const mix = () => {
  let a = spawn({}, 'p', { title: 'parent' }, 1000)
  a = spawn(a, 'c1', { parentId: 'p' }, 2000)
  a = spawn(a, 'c2', { parentId: 'p' }, 3000)
  a = spawn(a, 'other', { promptIndex: 1 }, 4000)
  return a
}

test('tree orders parents before children with depth', () => {
  const t = tree(mix(), { filter: 'all', sort: 'started' }, 5000)
  expect(t.map((i) => [i.rec.id, i.depth])).toEqual([['p', 0], ['c1', 1], ['c2', 1], ['other', 0]])
})

test('tree filter failed hides a done parent and lifts its failed child', () => {
  let a = mix()
  a = onEnd(a, 'p', { failed: false, now: 4500 })
  a = onEnd(a, 'c2', { failed: true, now: 4500 })
  expect(tree(a, { filter: 'failed', sort: 'started' }, 5000).map((i) => [i.rec.id, i.depth])).toEqual([['c2', 0]])
  expect(tree(a, { filter: 'finished', sort: 'started' }, 5000).map((i) => i.rec.id)).toEqual(['p'])
  expect(tree(a, { filter: 'running', sort: 'started' }, 5000).map((i) => [i.rec.id, i.depth])).toEqual([['c1', 0], ['other', 0]])
})

test('tree sorts siblings by cost, tokens and elapsed, descending', () => {
  let a = mix()
  a = onStep(a, 'c1', usage(0, 500), 'claude-sonnet-4-5', 2500)
  a = onStep(a, 'c2', usage(5000, 10), 'claude-sonnet-4-5', 3500)
  const kids = (sort: 'cost' | 'tokens' | 'elapsed') =>
    tree(a, { filter: 'all', sort }, 6000).filter((i) => i.depth === 1).map((i) => i.rec.id)
  expect(kids('cost')).toEqual(['c2', 'c1'])
  expect(kids('tokens')).toEqual(['c1', 'c2'])
  expect(kids('elapsed')).toEqual(['c1', 'c2'])
})

test('tree promptIndex keeps only that prompt', () => {
  expect(tree(mix(), { filter: 'all', sort: 'started', promptIndex: 1 }, 5000).map((i) => i.rec.id)).toEqual(['other'])
  expect(tree(mix(), { filter: 'all', sort: 'started', promptIndex: 0 }, 5000).map((i) => i.rec.id)).toEqual(['p', 'c1', 'c2'])
})

test('a step stores the model that answered and the effort it carried', () => {
  let a = spawn({}, 'a', { model: 'haiku', effort: 'low' })
  a = onStep(a, 'a', usage(10, 5), 'claude-haiku-4-5', 2000, 'high')
  expect(rec(a, 'a').model).toBe('claude-haiku-4-5')
  expect(rec(a, 'a').effort).toBe('high')
  a = onStep(a, 'a', usage(10, 5), 'claude-haiku-4-5', 3000)
  expect(rec(a, 'a').effort).toBe('high')
})

test('mergeList refreshes the model and effort of a known agent from its last request', () => {
  let a = spawn({}, 'a', { model: 'haiku' })
  a = mergeList(a, [info({ id: 'a', lastRequest: { at: 1, model: 'claude-haiku-4-5', effort: 'medium' } })], 3000)
  expect(rec(a, 'a').model).toBe('claude-haiku-4-5')
  expect(rec(a, 'a').effort).toBe('medium')
  a = mergeList(a, [info({ id: 'a', effort: 5 })], 4000)
  expect(rec(a, 'a').effort).toBe('5')
  a = mergeList(a, [info({ id: 'a' })], 5000)
  expect(rec(a, 'a').model).toBe('claude-haiku-4-5')
  expect(rec(a, 'a').effort).toBe('5')
})

test('an agent with an open tool call is not stuck, until its next step', () => {
  let a = spawn({}, 'a')
  a = onTool(a, 'a', 'Bash', 'cmake --build .')
  const late = rec(a, 'a').lastStepAt + 10 * STUCK_MS
  expect(stateOf(rec(a, 'a'), late)).toBe('running')
  a = onToolDone(a, 'a', late)
  expect(stateOf(rec(a, 'a'), late)).toBe('running')
  expect(stateOf(rec(a, 'a'), late + STUCK_MS + 1)).toBe('stuck')
  a = onToolDone(a, 'a', late)
  expect(rec(a, 'a').openTools).toBe(0)
  a = onTool(onTool(a, 'a', 'Bash', 'x'), 'a', 'Bash', 'y')
  expect(rec(a, 'a').openTools).toBe(2)
  a = onStep(a, 'a', usage(1, 1), 'claude-sonnet-4-5', late)
  expect(rec(a, 'a').openTools).toBe(0)
})

test('an agent with a live child is not stuck, once the child ended it is', () => {
  let a = spawn({}, 'p', {}, 0)
  a = spawn(a, 'c', { parentId: 'p' }, 0)
  const late = 10 * STUCK_MS
  expect(stateOf(rec(a, 'p'), late, a)).toBe('running')
  expect(stateOf(rec(a, 'p'), late)).toBe('stuck')
  expect(counts(a, late).stuck).toBe(1)
  a = onEnd(a, 'c', { failed: false, now: 5000 })
  expect(stateOf(rec(a, 'p'), late, a)).toBe('stuck')
})

test('an agent in a request is running however old its last step, until 90 s after it ends', () => {
  let a = spawn({}, 'a', {}, 0)
  a = onRequest(a, 'a')
  const late = 5 * 60_000
  expect(rec(a, 'a').inRequest).toBe(true)
  expect(stateOf(rec(a, 'a'), late)).toBe('running')
  a = onRequestEnd(a, 'a', late)
  expect(rec(a, 'a').inRequest).toBe(false)
  expect(rec(a, 'a').lastStepAt).toBe(late)
  expect(stateOf(rec(a, 'a'), late)).toBe('running')
  expect(stateOf(rec(a, 'a'), late + STUCK_MS + 1000)).toBe('stuck')
})

test('onEnd clears the request in flight', () => {
  let a = onRequest(spawn({}, 'a'), 'a')
  a = onEnd(a, 'a', { failed: false, now: 2000 })
  expect(rec(a, 'a').inRequest).toBe(false)
})

const grouped = () => {
  let a = spawn({}, 'a1', { promptIndex: 1 }, 1000)
  a = spawn(a, 'a2', { promptIndex: 1 }, 1000)
  a = spawn(a, 'b1', { promptIndex: 2 }, 1000)
  a = spawn(a, 'z', { promptIndex: 0 }, 1000)
  a = onEnd(a, 'a1', { failed: false, now: 5000 })
  a = onEnd(a, 'a2', { failed: false, now: 7000 })
  a = onEnd(a, 'z', { failed: false, now: 2000 })
  return a
}

test('promptGroups lists the newest prompt first with its live flag and end time', () => {
  const g = promptGroups(grouped())
  expect(g.map(x => x.promptIndex)).toEqual([2, 1, 0])
  expect(g[0]?.isLive).toBe(true)
  expect(g[0]?.endedAt).toBeUndefined()
  expect(g[1]?.isLive).toBe(false)
  expect(g[1]?.endedAt).toBe(7000)
  expect(Object.keys(g[1]?.agents ?? {}).sort()).toEqual(['a1', 'a2'])
  expect(g[2]?.endedAt).toBe(2000)
})

test('a group stays recent while live and for 5 minutes after its last agent ended', () => {
  const [live, old] = promptGroups(grouped())
  const ended = old?.endedAt ?? 0
  expect(isRecent(live!, 10 ** 9)).toBe(true)
  expect(isRecent(old!, ended + LINGER_MS - 1000)).toBe(true)
  expect(isRecent(old!, ended + LINGER_MS + 1000)).toBe(false)
})

test('recentAgents merges the live and the lingering groups only', () => {
  const now = 7000 + LINGER_MS - 1000
  expect(Object.keys(recentAgents(grouped(), now)).sort()).toEqual(['a1', 'a2', 'b1'])
  expect(Object.keys(recentAgents(grouped(), now + 3000)).sort()).toEqual(['b1'])
})

test('mergeList gives a new listed child the prompt of its known parent', () => {
  let a = spawn({}, 'p', { promptIndex: 3 })
  a = mergeList(a, [info({ id: 'c', parentId: 'p' }), info({ id: 'o', parentId: 'nobody' })], 2000)
  expect(rec(a, 'c').promptIndex).toBe(3)
  expect(rec(a, 'o').promptIndex).toBe(0)
})

test('prune drops the groups that ended over 12 hours ago, never a live one', () => {
  const kept = prune(grouped(), 7000 + KEEP_MS - 1000)
  expect(Object.keys(kept).sort()).toEqual(['a1', 'a2', 'b1'])
  const later = prune(grouped(), 10 ** 12)
  expect(Object.keys(later)).toEqual(['b1'])
})
