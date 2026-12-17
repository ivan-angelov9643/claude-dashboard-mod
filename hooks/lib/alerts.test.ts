import { expect, test } from 'claude-code/testing'

import { agentAlerts, replyAlert } from './alerts'
import { onEnd, onSpawn, stateOf } from './agents'
import type { Agents, AgentState } from './agents'
import { DEFAULTS } from './settings'

const spawn = (a: Agents, id: string, title = id): Agents =>
  onSpawn(a, { id, title, type: 'general-purpose', kind: 'subagent', promptIndex: 0, now: 0 })

const states = (a: Agents, now: number): Record<string, AgentState> =>
  Object.fromEntries(Object.values(a).map((r) => [r.id, stateOf(r, now)]))

const end = (a: Agents, id: string, now: number, failed = false): Agents =>
  onEnd(a, id, { failed, now })

test('running to done gives one agentDone toast with cost and m:ss elapsed', () => {
  const running = spawn({}, 'a', 'Find the bug')
  const prev = states(running, 1000)
  const done = end({ a: { ...running.a!, usd: 0.33 } }, 'a', 82_000)
  const out = agentAlerts(prev, done, 82_000, DEFAULTS).filter((x) => x.kind === 'agentDone')
  expect(out).toEqual([{ kind: 'agentDone', text: '✅ Find the bug · $0.33 · 1:22', ding: true }])
})

test('running to failed gives agentFailed', () => {
  const running = spawn({}, 'a', 'Find the bug')
  const out = agentAlerts(states(running, 1000), end(running, 'a', 5000, true), 5000, DEFAULTS)
  expect(out[0]).toEqual({ kind: 'agentFailed', text: '❌ Find the bug failed', ding: true })
})

test('running to waiting names the tool that asked, not the progress summary', () => {
  const running = spawn({}, 'a', 'Find the bug')
  const waiting: Agents = {
    a: { ...running.a!, status: 'waiting', needs: 'Searching the tree for callers', lastTool: { name: 'Bash', summary: 'rm -rf x' } },
  }
  const out = agentAlerts(states(running, 1000), waiting, 2000, DEFAULTS)
  expect(out).toEqual([{ kind: 'needs', text: '✋ Find the bug needs permission: Bash', ding: true }])
})

test('waiting before any tool call says only that it needs permission', () => {
  const running = spawn({}, 'a', 'Find the bug')
  const waiting: Agents = { a: { ...running.a!, status: 'waiting', needs: 'Searching' } }
  expect(agentAlerts(states(running, 1000), waiting, 2000, DEFAULTS)[0]?.text).toBe('✋ Find the bug needs permission')
})

test('running to stuck says 90 s and does not ding', () => {
  const running = spawn({}, 'a', 'Find the bug')
  const out = agentAlerts(states(running, 1000), running, 100_000, DEFAULTS)
  expect(out).toEqual([{ kind: 'stuck', text: '⚠️ Find the bug stuck 90 s', ding: false }])
})

test('a stopped agent toasts without a ding', () => {
  const running = spawn({}, 'a', 'Find the bug')
  const stopped: Agents = { a: { ...end(running, 'a', 5000).a!, stopRequested: true } }
  const out = agentAlerts(states(running, 1000), stopped, 5000, DEFAULTS)
  expect(out[0]).toEqual({ kind: 'stopped', text: '⏹️ Find the bug stopped', ding: false })
})

test('two agents ending at once give both alerts, then allDone with the total cost', () => {
  let a = spawn(spawn({}, 'a', 'One'), 'b', 'Two')
  const prev = states(a, 1000)
  a = { a: { ...a.a!, usd: 1 }, b: { ...a.b!, usd: 0.41 } }
  a = end(end(a, 'a', 5000), 'b', 5000)
  const out = agentAlerts(prev, a, 5000, DEFAULTS)
  expect(out.map((x) => x.kind)).toEqual(['agentDone', 'agentDone', 'allDone'])
  expect(out[2]).toEqual({ kind: 'allDone', text: '🎉 All agents done · $1.41', ding: true })
})

test('no allDone while another agent still runs', () => {
  const a = spawn(spawn({}, 'a'), 'b')
  const out = agentAlerts(states(a, 1000), end(a, 'a', 5000), 5000, DEFAULTS)
  expect(out.map((x) => x.kind)).toEqual(['agentDone'])
})

test('a teammate going idle is not all done', () => {
  const running = spawn({}, 'a', 'Mate')
  const idle: Agents = { a: { ...running.a!, status: 'idle' } }
  expect(agentAlerts(states(running, 1000), idle, 2000, DEFAULTS)).toEqual([])
})

test('allDone still fires when one agent ends while a teammate goes idle', () => {
  const a = spawn(spawn({}, 'a'), 'mate')
  const next: Agents = { ...end(a, 'a', 5000), mate: { ...a.mate!, status: 'idle' } }
  expect(agentAlerts(states(a, 1000), next, 5000, DEFAULTS).map(x => x.kind)).toEqual(['agentDone', 'allDone'])
})

test('no allDone when nothing was active before', () => {
  const done = end(spawn({}, 'a'), 'a', 5000)
  expect(agentAlerts(states(done, 5000), done, 6000, DEFAULTS)).toEqual([])
})

test('an unchanged state gives no alert', () => {
  const done = end(spawn({}, 'a'), 'a', 5000)
  expect(agentAlerts({ a: 'done' }, done, 6000, DEFAULTS)).toEqual([])
})

test('an agent not in prev is a baseline, not an alert', () => {
  const done = end(spawn({}, 'a'), 'a', 5000)
  expect(agentAlerts({}, done, 6000, DEFAULTS)).toEqual([])
})

test('a disabled kind gives none, and ding off silences every ding', () => {
  const running = spawn({}, 'a')
  const done = end(running, 'a', 5000)
  const off = { ...DEFAULTS, alerts: { ...DEFAULTS.alerts, agentDone: false, allDone: false } }
  expect(agentAlerts(states(running, 1000), done, 5000, off)).toEqual([])
  const mute = { ...DEFAULTS, ding: false }
  const out = agentAlerts(states(running, 1000), done, 5000, mute)
  expect(out.length).toBe(2)
  expect(out.every((x) => !x.ding)).toBe(true)
})

test('replyAlert formats steps and cost', () => {
  expect(replyAlert(6, 0.21, DEFAULTS)).toEqual({
    kind: 'reply',
    text: '✅ Claude replied · 🔁 6 · 💰 $0.21',
    ding: true,
  })
})

test('replyAlert drops the cost when unknown, and respects the toggles', () => {
  expect(replyAlert(2, null, DEFAULTS)?.text).toBe('✅ Claude replied · 🔁 2')
  expect(replyAlert(6, 0.21, { ...DEFAULTS, ding: false })?.ding).toBe(false)
  expect(replyAlert(6, 0.21, { ...DEFAULTS, alerts: { ...DEFAULTS.alerts, reply: false } })).toBe(null)
})
