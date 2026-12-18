import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Last, Ledger, ToolCost, Turn } from '../types'
import { agentAlerts, replyAlert } from './lib/alerts'
import type { Alert } from './lib/alerts'
import { KEEP_MS, mergeList, onEnd, onPlan, onRequest, onRequestEnd, onSpawn, onStep, onTool, onToolDone, prune, stateOf } from './lib/agents'
import type { AgentKind } from './lib/agents'
import { cut, k, modelLabel, usd } from './lib/format'
import { priceOf, stepUsd, totalIn } from './lib/price'
import { normalizeSettings } from './lib/settings'
import { renderAgentsPane } from './ui/agents-pane'
import { dayOf, pct, refreshDayCost, renderBand } from './ui/band'
import { discardDraft, onSettingsMessage, renderSettingsPane } from './ui/settings-pane'

const last = atom({ plugin: 'dashboard', key: 'last' } as const, null)
const turn = atom({ plugin: 'dashboard', key: 'turn' } as const, null)
const lastTurn = atom({ plugin: 'dashboard', key: 'lastTurn' } as const, null)
const tools = atom({ plugin: 'dashboard', key: 'tools' } as const, {})
const limits = atom({ plugin: 'dashboard', key: 'limits' } as const, null)
const ledger = atom({ plugin: 'dashboard', key: 'ledger' } as const, null)
const agents = atom({ plugin: 'dashboard', key: 'agents' } as const, {})
const agentStates = atom({ plugin: 'dashboard', key: 'agentStates' } as const, {})
const baseTokens = atom({ plugin: 'dashboard', key: 'baseTokens' } as const, null)
const cacheSaved = atom({ plugin: 'dashboard', key: 'cacheSaved' } as const, 0)
const promptCount = atom({ plugin: 'dashboard', key: 'promptCount' } as const, 0)
const prompts = atom({ plugin: 'dashboard', key: 'prompts' } as const, {})
const lastEffort = atom({ plugin: 'dashboard', key: 'lastEffort' } as const, null)
const mainPlan = atom({ plugin: 'dashboard', key: 'mainPlan' } as const, null)
const lastPrune = atom({ plugin: 'dashboard', key: 'lastPrune' } as const, null)

// Both come from the plugin's `userConfig` (see plugin.json) when `register` runs.
// ledgerFile: an absolute path shared by every chat, so the weekly split adds up across
// all of them; empty uses `$.store` instead. projectsRoot: the folder whose direct
// children are your projects (lower-case, forward slashes, trailing slash); empty means
// the project is the session's own folder name.
let ledgerFile = ''
let projectsRoot = ''
// 'claude-sonnet-5-5' + 'medium' -> 'Sonnet 5.5 / Medium'
const modelEffort = (model: string, effort: string) =>
  `${modelLabel(model).name.replace(/^claude-/, '')} / ${effort.charAt(0).toUpperCase()}${effort.slice(1)}`

// The argument that says most about a call, for the agent row: its first line, 40 cells.
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt']
const summarize = (input: object): string => {
  const fields = input as Record<string, unknown>
  const key = SUMMARY_KEYS.find(f => typeof fields[f] === 'string')
  return key === undefined ? '' : cut(String(fields[key]).replace(/\s+/g, ' ').trim(), 40)
}

const PROGRESS_TOOL = 'mcp__dashboard__agent_progress'
// Types that finish in a step or two: a plan bar means nothing there.
const QUICK_TYPES = ['Explore']
const PROGRESS_NUDGE = `If you work through a plan, call the ${PROGRESS_TOOL} tool after each step with done, total and a short step name.`
const MAIN_NUDGE = `When you work through a plan of three or more steps, call the ${PROGRESS_TOOL} tool after each step with done, total and a short step name, so the user's dashboard shows a progress bar.`

const loadSettings = async ($: EngineInterface) => normalizeSettings(await $.store.get('settings').catch(() => undefined))

async function isBelow($: EngineInterface, surface: string) {
  return surface === 'terminal' && (await loadSettings($)).position === 'below'
}

// A Windows terminal has no clip player of the engine's own, so there the clip goes through PowerShell.
async function playSound($: EngineInterface, asset: string) {
  const platform = (await $.session.info().catch(() => undefined))?.platform
  if (platform === 'windows') {
    const file = `${$.plugin.root}/${asset}`.replace(/\//g, '\\').replace(/'/g, "''")
    const ran = await $.process
      .run(['powershell', '-NoProfile', '-NonInteractive', '-Command', `(New-Object Media.SoundPlayer '${file}').PlaySync()`], { timeoutMs: 8000 })
      .catch(() => undefined)
    if (ran?.exitCode === 0) return
  }
  await $.audio.play({ asset }).catch(() => undefined)
}

// One toast each, and a single sound however many of them ask for it: the chat's own reply gets the fuller one.
const announce = ($: EngineInterface, alerts: Alert[]) => {
  for (const a of alerts) $.ui.toast(a.text)
  const rings = alerts.filter(a => a.ding)
  if (rings.length === 0) return
  void playSound($, rings.some(a => a.kind === 'reply') ? 'assets/reply.wav' : 'assets/ding.wav')
}

// The new states are merged, never replaced: the spawn hook may have seeded one meanwhile.
const checkAgents = async ($: EngineInterface) => {
  const [all, prev, settings, now] = await Promise.all([read($, agents), read($, agentStates), loadSettings($), $.clock.now()])
  const states = Object.fromEntries(Object.values(all).map(r => [r.id, stateOf(r, now, all)]))
  await update($, agentStates, cur => ({ ...cur, ...states }))
  announce($, agentAlerts(prev, all, now, settings))
}

// Rides the person's own activity, at most once per 12 h, so an idle chat runs no cleanup.
const cleanUp = async ($: EngineInterface) => {
  const now = await $.clock.now()
  const at = await read($, lastPrune)
  if (at !== null && now - at < KEEP_MS) return
  await update($, lastPrune, () => now)
  const kept = await update($, agents, a => prune(a, now))
  await update($, agentStates, s => Object.fromEntries(Object.entries(s).filter(([id]) => id in kept)))
}

// The system prompt hook (prompt.compose) cannot tell a subagent's loop, so the line rides
// the task prompt instead.
const nudged = async ($: EngineInterface, e: { prompt: string; subagentType: string; resume?: unknown; isTeammate?: true; workflow?: unknown }) => {
  if (e.resume !== undefined || e.isTeammate || e.workflow) return e.prompt
  const { progressScope } = await loadSettings($)
  if (progressScope === 'notQuick' && QUICK_TYPES.includes(e.subagentType)) return e.prompt
  return `${e.prompt}\n\n${PROGRESS_NUDGE}`
}

// Category = the project folder the session runs in.
const projectOf = async ($: EngineInterface) => {
  const root = (await $.session.root()).replace(/\\/g, '/')
  if (projectsRoot && root.toLowerCase().startsWith(projectsRoot)) {
    return root.slice(projectsRoot.length).split('/')[0] || root.split('/').filter(Boolean).pop() || root
  }
  return root.split('/').filter(Boolean).pop() ?? root
}

const loadLedger = async ($: EngineInterface): Promise<Ledger | null> => {
  try {
    if (!ledgerFile) return ((await $.store.get('ledger')) as Ledger | undefined) ?? null
    if (!(await $.fs.exists(ledgerFile))) return null
    return JSON.parse(await $.fs.read(ledgerFile)) as Ledger
  } catch {
    return null
  }
}

const saveLedger = async ($: EngineInterface, L: Ledger) => {
  if (ledgerFile) await $.fs.write(ledgerFile, JSON.stringify(L))
  else await $.store.set('ledger', L)
}

const add = (m: Record<string, number>, key: string, by: number) => ({
  ...m,
  [key]: Math.round(((m[key] ?? 0) + by) * 10) / 10,
})

const ranked = (m: Record<string, number>) =>
  Object.entries(m)
    .sort((a, b) => b[1] - a[1])
    .map(([name, v]) => `${name} ${pct(v)}`)
    .join(' · ') || 'nothing yet'

type Open = {
  total: number
  out: number
  model: string
  expect: number
  ids: string[]
}

// `session.start` fires again on a reload or an enable: the old tick is stopped first, so ticks never pile up.
let stopTick: (() => void) | undefined

export const register: Register = (on, options) => {
  ledgerFile = String(options.ledgerFile ?? '').trim()
  const root = String(options.projectsRoot ?? '').trim().replace(/\\/g, '/').toLowerCase()
  projectsRoot = root === '' ? '' : root.endsWith('/') ? root : `${root}/`

  // Per loop (main or a subagent): the last step that asked for tools, waiting for the
  // next request to show how much context its results added.
  const open = new Map<string, Open>()

  on('session.start', async ($, e, next) => {
    // The tick refreshes the list, toasts what changed (a stuck agent included) and redraws.
    stopTick?.()
    const tick = $.clock.every(1000, async () => {
      const list = await $.agent.list().catch(() => [])
      if (list.length > 0) {
        const now = await $.clock.now()
        await update($, agents, a => mergeList(a, list, now))
      }
      await checkAgents($).catch(() => undefined)
      await refreshDayCost($).catch(() => undefined)
      $.ui.invalidate('ui.render')
    })
    stopTick = typeof tick === 'function' ? tick : undefined
    // The tool first: every subagent is told to call it. Each command has its own catch, so
    // one the engine refuses cannot stop the rest of this hook.
    await $.tool.register({
      name: 'agent_progress',
      description: 'Report how far a plan has got, for the agents pane: call it after each plan step.',
      inputSchema: {
        type: 'object',
        properties: {
          done: { type: 'number', description: 'Steps finished so far.' },
          total: { type: 'number', description: 'Steps in the whole plan.' },
          step: { type: 'string', description: 'A few words on the step just finished.' },
        },
        required: ['done', 'total'],
      },
      isDeferred: false,
      isReadOnly: true,
    }).catch(() => undefined)
    await $.command
      .register({ name: 'weekly', description: 'Weekly limit used, split by project, model / effort and day' })
      .catch(() => undefined)
    await $.command
      .register({ name: 'dash', description: 'Choose what the dashboard shows and when it alerts' })
      .catch(() => undefined)
    await $.command
      .register({ name: 'dash-agents', description: 'Show this chat\'s agents in a pane' })
      .catch(() => undefined)
    await update($, ledger, () => null)
    const file = await loadLedger($)
    if (file) await update($, ledger, () => file)
    await cleanUp($).catch(() => undefined)
    return next(e)
  })

  // A typed /effort shows in the band at once, not with the next request.
  on('command.run', { command: 'effort' }, async ($, e, next) => {
    const level = e.args.trim()
    if (['low', 'medium', 'high', 'xhigh', 'max'].includes(level)) {
      await update($, lastEffort, () => level)
      await $.store.set('lastEffort', level).catch(() => undefined)
      $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  on('command.run', { command: 'weekly' }, async $ => {
    const L = (await loadLedger($)) ?? (await read($, ledger))
    if (!L) return { text: 'No weekly data yet: it fills as you work.' }
    const days = Object.keys(L.byDay)
      .sort()
      .reverse()
      .map(d => `${d}: ${ranked(L.byDay[d] as Record<string, number>)}`)
    return {
      text: [
        `Weekly limit now ${pct(L.last)} (resets ${L.week.slice(0, 10)}).`,
        `Of that, since tracking began this week:`,
        `By project: ${ranked(L.byProject)}`,
        `By model / effort: ${ranked(L.byModel)}`,
        `By day:`,
        ...days,
      ].join('\n'),
    }
  })

  on('command.run', { command: 'dash-agents' }, async $ => {
    await cleanUp($).catch(() => undefined)
    await $.ui.open({ id: 'dashboard-agents', title: 'Dashboard agents' })
    return { text: 'Agents pane opened.' }
  }).catch(() => ({ text: 'Could not open the agents pane.' }))

  on('command.run', { command: 'dash' }, async $ => {
    await discardDraft($)
    await $.ui.open({ id: 'dashboard-settings', title: 'Dashboard settings' })
    return { text: 'Dashboard settings opened.' }
  }).catch(() => ({ text: 'Could not open the dashboard settings.' }))

  // What a chip of the settings pane posts (hooks/ui/settings-chip.tsx).
  on('ui.message', async ($, e, next) => {
    await onSettingsMessage($, e)
    return next(e)
  })

  on('tool.run', { tool: PROGRESS_TOOL }, async ($, e) => {
    const agentId = e.agentId
    const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)
    if (agentId === undefined) {
      const total = count(e.total)
      const step = typeof e.step === 'string' && e.step !== '' ? cut(e.step, 80) : undefined
      const plan = { done: Math.min(count(e.done), total), total, at: await $.clock.now(), ...(step === undefined ? {} : { step }) }
      await update($, mainPlan, () => plan)
      $.ui.invalidate('ui.render')
    } else {
      const total = count(e.total)
      const plan = {
        done: Math.min(count(e.done), total),
        total,
        step: typeof e.step === 'string' && e.step !== '' ? cut(e.step, 80) : undefined,
      }
      await update($, agents, a => onPlan(a, agentId, plan))
    }
    return { result: 'ok' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta) {
      // The plan bar shows the plan of the last prompt only.
      await update($, mainPlan, () => null)
      await cleanUp($).catch(() => undefined)
      const n = await update($, promptCount, c => c + 1)
      const text = cut((e.text.split('\n').find(l => l.trim() !== '') ?? '').replace(/\s+/g, ' ').trim(), 60)
      const at = await $.clock.now()
      await update($, prompts, p => Object.fromEntries(Object.entries({ ...p, [String(n)]: { text, at } }).slice(-50)))
    }
    open.clear()
    const finished = await read($, turn)
    if (finished) await update($, lastTurn, () => finished)
    await update($, turn, () => null)
    return next(e)
  })

  // The main chat is asked for plan reports only while the plan bar is on the band.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    const { sections } = r
    if (!(await loadSettings($)).plan) return r
    return { ...r, sections: [...sections, { id: 'dashboard:plan', text: MAIN_NUDGE, scope: 'session' as const }] }
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next({ ...e, prompt: await nudged($, e) })
    // A resumed agent keeps its record; the next list merge shows it active again.
    if (r.deny !== undefined || r.agentId === undefined || e.resume !== undefined) return r
    const id = r.agentId
    const kind: AgentKind = e.isTeammate ? 'teammate' : e.workflow ? 'workflow' : e.background ? 'background' : 'subagent'
    const effort = (await $.agent.list().catch(() => [])).find(i => i.id === id)?.effort
    const now = await $.clock.now()
    const parent = e.parentAgentId === undefined ? undefined : (await read($, agents))[e.parentAgentId]
    const promptIndex = parent?.promptIndex ?? (await read($, promptCount))
    await update($, agents, a =>
      onSpawn(a, {
        id,
        parentId: e.parentAgentId,
        title: e.description,
        type: e.subagentType,
        kind,
        model: r.model,
        effort: effort === undefined ? undefined : String(effort),
        promptIndex,
        now,
      }),
    )
    // Seeded so a fast agent still alerts: an agent missing from this map is only a baseline.
    await update($, agentStates, s => ({ ...s, [id]: 'running' as const }))
    $.ui.invalidate('ui.render')
    return r
  })

  on('turn.step', async function* ($, e, next) {
    const at = await $.clock.now()
    const requester = e.agentId
    if (requester !== undefined) await update($, agents, a => onRequest(a, requester))
    let r
    try {
      r = yield* next(e)
    } finally {
      if (requester !== undefined) {
        const ended = await $.clock.now()
        await update($, agents, a => onRequestEnd(a, requester, ended))
      }
    }
    const u = r.usage
    if (!u) return r

    const key = e.agentId ?? 'main'
    const total = totalIn(u)
    const p = priceOf(u.model)
    const stepCost = p ? stepUsd(u, p) : null
    if (p && u.cache_read_input_tokens > 0) {
      const saved = (u.cache_read_input_tokens * p.in * (1 - p.read)) / 1e6
      await update($, cacheSaved, n => n + saved)
    }
    const agentId = e.agentId
    if (agentId !== undefined) {
      const now = await $.clock.now()
      await update($, agents, a => onStep(a, agentId, u, u.model, now, e.effort === undefined ? undefined : String(e.effort)))
    }
    const effort = String(e.effort ?? 'default')
    // The band shows the last level a main request carried, whatever model comes next.
    if (agentId === undefined && typeof e.effort === 'string' && e.effort !== (await read($, lastEffort))) {
      await update($, lastEffort, () => e.effort as string)
      await $.store.set('lastEffort', e.effort).catch(() => undefined)
    }

    // 0. Weekly-limit points: whoever is running when the meter moves is charged.
    try {
      const { rateLimits } = await $.session.usage()
      const wk = rateLimits.find(x => x.kind === 'seven_day')
      const fh = rateLimits.find(x => x.kind === 'five_hour')
      await update($, limits, () => ({ five: fh?.percentUsed ?? null, week: wk?.percentUsed ?? null }))
      if (wk) {
        const file = await loadLedger($)
        const week = wk.resetsAt ?? ''
        const isSameWeek = file !== null && file.week === week && wk.percentUsed >= file.last
        let L: Ledger = isSameWeek
          ? (file as Ledger)
          : { week, last: wk.percentUsed, byProject: {}, byModel: {}, byDay: {} }
        const delta = isSameWeek ? Math.round((wk.percentUsed - L.last) * 10) / 10 : 0
        if (delta > 0) {
          const project = await projectOf($)
          const day = dayOf(at)
          const byDay = { ...L.byDay, [day]: add(L.byDay[day] ?? {}, project, delta) }
          const days = Object.keys(byDay).sort()
          for (const d of days.slice(0, Math.max(0, days.length - 14))) delete byDay[d]
          L = {
            ...L,
            last: wk.percentUsed,
            byProject: add(L.byProject, project, delta),
            byModel: add(L.byModel, modelEffort(u.model, effort), delta),
            byDay,
          }
        }
        if (delta > 0 || !isSameWeek) await saveLedger($, L)
        await update($, ledger, () => L)
      }
    } catch {
      // The weekly split is a bonus: never let it break a step.
    }

    // 1. The previous step's tool results are the growth in context since it.
    const prev = open.get(key)
    if (prev && prev.ids.length > 0) {
      const result = Math.max(0, total - prev.total - prev.out)
      const each = Math.round(result / prev.ids.length)
      const pp = priceOf(prev.model)
      const ttl1h = (u.ephemeral_1h_input_tokens ?? 0) > 0
      await update($, tools, t => {
        const next2 = { ...t }
        for (const id of prev.ids) {
          const c = next2[id]
          if (!c) continue
          next2[id] = {
            ...c,
            result: each,
            usd: pp ? (c.gen * pp.out + each * pp.in * (ttl1h ? 2 : 1.25)) / 1e6 : null,
          }
        }
        return next2
      })
      if (key === 'main') {
        await update($, turn, t => (t ? { ...t, resultTokens: t.resultTokens + result } : t))
      }
    }

    // 2. This step's calls are matched to their ids as `tool.call` fires.
    open.set(key, {
      total,
      out: u.output_tokens,
      model: u.model,
      expect: r.toolUses.length,
      ids: [],
    })

    if (key === 'main') {
      await update($, baseTokens, base => base ?? total)
      const prevLast = await read($, last)
      const has1h = (u.ephemeral_1h_input_tokens ?? 0) > 0
      const has5m = (u.ephemeral_5m_input_tokens ?? 0) > 0
      const l: Last = {
        at,
        ttl: has1h ? '1h' : has5m ? '5m' : (prevLast?.ttl ?? '1h'),
        isTtlKnown: has1h || has5m || (prevLast?.isTtlKnown ?? false),
        model: u.model,
        effort,
        ctx: total,
      }
      await update($, last, () => l)
      await update($, turn, t => {
        const base: Turn = t ?? {
          steps: 0,
          outTokens: 0,
          shownTokens: 0,
          resultTokens: 0,
          usd: 0,
          model: u.model,
          effort,
        }
        return {
          ...base,
          steps: base.steps + 1,
          outTokens: base.outTokens + u.output_tokens,
          shownTokens: (base.shownTokens ?? 0) + Math.round(r.answer.length / 4),
          usd: base.usd === null || stepCost === null ? null : base.usd + stepCost,
          model: u.model,
          effort,
        }
      })
    }
    return r
  })

  on('tool.call', async ($, e, next) => {
    const o = open.get(e.agentId ?? 'main')
    if (o && e.tool_use_id && o.ids.length < o.expect) {
      o.ids.push(e.tool_use_id)
      const cost: ToolCost = {
        gen: Math.round(o.out / o.expect),
        result: null,
        shared: o.expect,
        usd: null,
      }
      const id = e.tool_use_id
      await update($, tools, t => {
        const keys = Object.keys(t)
        const kept = keys.length > 300 ? keys.slice(-250) : keys
        const out: Record<string, ToolCost> = {}
        for (const key of kept) out[key] = t[key] as ToolCost
        out[id] = cost
        return out
      })
    }
    const agentId = e.agentId
    if (agentId !== undefined) {
      const summary = summarize(e)
      await update($, agents, a => onTool(a, agentId, e.tool, summary))
    }
    // The call stays open while next runs, so a long tool is not read as a stall.
    try {
      return await next(e)
    } finally {
      if (agentId !== undefined) {
        const now = await $.clock.now()
        await update($, agents, a => onToolDone(a, agentId, now))
      }
    }
  })

  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId
    if (agentId !== undefined) {
      const now = await $.clock.now()
      await update($, agents, a =>
        onEnd(a, agentId, {
          answer: e.answer,
          failed: e.reason === 'error' || e.reason === 'refusal',
          isStopped: e.reason === 'aborted',
          now,
        }),
      )
    }
    const r = await next(e)
    const t = await read($, turn)
    if (agentId === undefined) {
      const l = await read($, last)
      if (l && t) await $.store.set('seen', { last: l, turn: t }).catch(() => undefined)
    }
    if (agentId === undefined && e.reason === 'answer' && t) {
      const alert = replyAlert(t.steps, t.usd, await loadSettings($))
      if (alert) announce($, [alert])
    }
    return r
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const c = (await read($, tools))[e.props.tool_use_id]
    if (!c) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const row = await next(e)
    const share = c.shared > 1 ? ` (1 of ${c.shared})` : ''
    return (
      <Box flexDirection="column">
        {row}
        <Text dimColor>
          {'  '}tokens: call {k(c.gen)}
          {share} · result {c.result === null ? '…' : k(c.result)}
          {c.usd === null ? '' : ` · ≈${usd(c.usd)}`}
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: 'dashboard-agents' }, ($, e) => renderAgentsPane($, e))
  on('ui.render', { component: 'Pane', requestId: 'dashboard-settings' }, ($, e) => renderSettingsPane($, e))

  // The terminal's band goes under the prompt, in the hint line's place with the hint kept below it.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    if (!(await isBelow($, e.surface))) return next(e)
    const { Box } = $.ui.resolve(e)
    const band = await renderBand($, e)
    return (
      <Box flexDirection="column">
        {band}
        {await next(e)}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) =>
    e.props.hasSurvey || (await isBelow($, e.surface)) ? next(e) : renderBand($, e),
  )
}
