import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, TurnUsage } from 'claude-code'

import type { Last, Ledger, ToolCost, Turn } from '../types'

const last = atom({ plugin: 'usage-dashboard', key: 'last' } as const, null)
const turn = atom({ plugin: 'usage-dashboard', key: 'turn' } as const, null)
const tools = atom({ plugin: 'usage-dashboard', key: 'tools' } as const, {})
const limits = atom({ plugin: 'usage-dashboard', key: 'limits' } as const, null)
const ledger = atom({ plugin: 'usage-dashboard', key: 'ledger' } as const, null)

// Both come from the plugin's `userConfig` (see plugin.json) when `register` runs.
// ledgerFile: an absolute path shared by every chat, so the weekly split adds up across
// all of them; empty uses `$.store` instead. projectsRoot: the folder whose direct
// children are your projects (lower-case, forward slashes, trailing slash); empty means
// the project is the session's own folder name.
let ledgerFile = ''
let projectsRoot = ''
// Segment colours, by a project's place in the alphabetical list, so they stay put.
const PALETTE = ['#4f9cf9', '#f5a524', '#17c964', '#f31260', '#a78bfa', '#22d3ee', '#f472b6', '#a3e635']
const OTHER = '#6b7280'
const FREE = '#3f3f46'
const isHidden = atom({ plugin: 'usage-dashboard', key: 'isWeeklyHidden' } as const, false)

// API list prices, USD per million tokens. `read` is the cache-hit multiplier of the
// input price (0.1 on most models). Source: platform.claude.com pricing page, 2026-12-02.
// A model that matches nothing shows tokens only, no dollars.
type Price = { in: number; out: number; read: number }
const PRICES: [RegExp, Price][] = [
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

const priceOf = (model: string): Price | null =>
  PRICES.find(([re]) => re.test(model))?.[1] ?? null

const totalIn = (u: TurnUsage) =>
  u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens

// What one API response cost at list price: fresh input, cache writes (1.25x for 5m,
// 2x for 1h), cache reads, output.
const stepUsd = (u: TurnUsage, p: Price): number => {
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

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `${Math.round(n)}`)
const usd = (x: number) => `$${x.toFixed(x < 0.1 ? 3 : 2)}`
const pct = (x: number) => `${(Math.round(x * 10) / 10).toFixed(1)}%`
// 83 minutes -> '1h 23m'; under an hour '23m'; under a minute '45s'.
const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 3600
    ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
    : s >= 60
      ? `${Math.floor(s / 60)}m`
      : `${s}s`
}

// 'claude-sonnet-5-5' + 'medium' -> 'Sonnet 5.5 / Medium'
const modelLabel = (model: string, effort: string) => {
  const m = /(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(model)
  const name = m
    ? `${(m[1] as string).charAt(0).toUpperCase()}${(m[1] as string).slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
    : model.replace(/^claude-/, '')
  return `${name} / ${effort.charAt(0).toUpperCase()}${effort.slice(1)}`
}

const dayOf = (ms: number) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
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

export const register: Register = (on, options) => {
  ledgerFile = String(options.ledgerFile ?? '').trim()
  const root = String(options.projectsRoot ?? '').trim().replace(/\\/g, '/').toLowerCase()
  projectsRoot = root === '' ? '' : root.endsWith('/') ? root : `${root}/`

  // Per loop (main or a subagent): the last step that asked for tools, waiting for the
  // next request to show how much context its results added.
  const open = new Map<string, Open>()

  on('session.start', async ($, e, next) => {
    $.clock.every(10_000, () => $.ui.invalidate('ui.render'))
    await $.command.register({
      name: 'weekly',
      description: 'Weekly limit used, split by project, model / effort and day',
    })
    await update($, ledger, () => null)
    const file = await loadLedger($)
    if (file) await update($, ledger, () => file)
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

  on('prompt.submit', async ($, e, next) => {
    open.clear()
    await update($, turn, () => null)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const at = await $.clock.now()
    const r = yield* next(e)
    const u = r.usage
    if (!u) return r

    const key = e.agentId ?? 'main'
    const total = totalIn(u)
    const p = priceOf(u.model)
    const stepCost = p ? stepUsd(u, p) : null
    const effort = String(e.effort ?? 'default')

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
            byModel: add(L.byModel, modelLabel(u.model, effort), delta),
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
    return next(e)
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

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const l = await read($, last)
    if (e.props.hasSurvey || l === null) return next(e)
    const t = await read($, turn)
    const { Box, Button, Text } = $.ui.resolve(e)
    const lim = await read($, limits)
    const L = await read($, ledger)
    const hidden = await read($, isHidden)
    const today = L?.byDay[dayOf(await $.clock.now())] ?? {}
    const week = lim?.week ?? L?.last ?? null

    // One bar for the whole weekly limit, cut into a coloured segment per project.
    const names = Object.keys(L?.byProject ?? {}).sort()
    const colorOf = (n: string) => PALETTE[names.indexOf(n) % PALETTE.length] as string
    const parts = Object.entries(L?.byProject ?? {}).sort((a, b) => b[1] - a[1])
    const tracked = parts.reduce((n, [, v]) => n + v, 0)
    const other = Math.max(0, (week ?? 0) - tracked)
    const free = Math.max(0, 100 - Math.max(week ?? 0, tracked))
    const legend: { name: string; v: number; color: string; note: string }[] = [
      ...parts.map(([name, v]) => ({
        name,
        v,
        color: colorOf(name),
        note: ` (today ${pct(today[name] ?? 0)})`,
      })),
      ...(other >= 0.05 ? [{ name: 'Not tracked', v: other, color: OTHER, note: '' }] : []),
      { name: 'Free', v: free, color: FREE, note: '' },
    ]

    const left = l.at + (l.ttl === '1h' ? 3_600_000 : 300_000) - (await $.clock.now())
    const p = priceOf(l.model)
    const cached = p ? usd((l.ctx * p.in * p.read) / 1e6) : null
    const uncached = p ? usd((l.ctx * p.in * (l.ttl === '1h' ? 2 : 1.25)) / 1e6) : null
    const color = left <= 0 ? 'red' : left < 120_000 ? 'yellow' : 'green'
    const prices =
      cached === null || uncached === null
        ? ''
        : left > 0
          ? ` · ${cached} -> ${uncached} (x${Number((((l.ttl === '1h' ? 2 : 1.25) / (p?.read ?? 1))).toFixed(1))})`
          : ` · ${uncached}`

    return (
      <Box flexDirection="column">
        <Text color={color}>
          Cache: {left > 0 ? clock(left) : 'cold'}
          {prices} for {k(l.ctx)}
        </Text>
        {t === null ? null : (
          <Text dimColor>
            Last prompt: {t.steps} steps · wrote {k(t.outTokens)} tokens (≈{k(t.shownTokens ?? 0)} shown) ·
            tools returned {k(t.resultTokens)}
            {t.usd === null ? '' : ` · ≈${usd(t.usd)}`} · {modelLabel(t.model, t.effort)}
          </Text>
        )}
        {week === null ? null : hidden ? (
          <Box>
            <Button key="show" label="+" onPress={() => update($, isHidden, () => false)} />
            <Text dimColor> Weekly limit {pct(week)}</Text>
          </Box>
        ) : (
          <Box key="weekly-bar">
            <Button key="hide" label="−" onPress={() => update($, isHidden, () => true)} />
            <Text dimColor> Weekly {pct(week)} </Text>
            <Box flexGrow={1}>
              {legend.map(s =>
                s.v >= 0.05 ? (
                  <Box width={`${Math.min(100, s.v)}%`} backgroundColor={s.color}>
                    <Text> </Text>
                  </Box>
                ) : null,
              )}
            </Box>
            <Box
              position="absolute"
              top={-(legend.length + 2)}
              left={4}
              display="none"
              hover={{ display: 'flex' }}
              flexDirection="column"
              borderStyle="round"
              paddingX={1}
            >
              {legend.map(s => (
                <Text>
                  <Text color={s.color}>■</Text> {s.name} {pct(s.v)}
                  {s.note}
                </Text>
              ))}
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
