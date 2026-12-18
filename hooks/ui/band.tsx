import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { counts, recentAgents } from '../lib/agents'
import { applyAppearance } from '../lib/appearance'
import { cacheView } from '../lib/cache'
import { cells, effortLabel, fit, fitPair, k, levelColor, modelLabel, usd } from '../lib/format'
import { fetchDay, isGateway } from '../lib/gateway'
import { pal } from '../lib/palette'
import { priceOf } from '../lib/price'
import { readSeen } from '../lib/seen'
import { bandLines, normalizeSettings } from '../lib/settings'
import type { WidgetId } from '../lib/settings'
import { barRuns, barSvg, CELL_PX, frame, tally } from './look'

// The same keys register.tsx writes.
const last = atom({ plugin: 'dashboard', key: 'last' } as const, null)
const turn = atom({ plugin: 'dashboard', key: 'turn' } as const, null)
const limits = atom({ plugin: 'dashboard', key: 'limits' } as const, null)
const ledger = atom({ plugin: 'dashboard', key: 'ledger' } as const, null)
const agents = atom({ plugin: 'dashboard', key: 'agents' } as const, {})
const lastTurn = atom({ plugin: 'dashboard', key: 'lastTurn' } as const, null)
const baseTokens = atom({ plugin: 'dashboard', key: 'baseTokens' } as const, null)
const cacheSaved = atom({ plugin: 'dashboard', key: 'cacheSaved' } as const, 0)
const hintShown = atom({ plugin: 'dashboard', key: 'isHintShown' } as const, false)
// The last effort a main request carried; it outlives a change of model.
const lastEffort = atom({ plugin: 'dashboard', key: 'lastEffort' } as const, null)

// The gateway's figure for today and when it was asked; refreshDayCost fills it, drawing only reads it.
const dayCost = atom({ plugin: 'dashboard', key: 'dayCost' } as const, null)
const mainPlan = atom({ plugin: 'dashboard', key: 'mainPlan' } as const, null)
// A plan nobody has reported on for this long is dropped from the band; a finished one stays for 5 minutes.
const PLAN_STALE_MS = 30 * 60_000
const PLAN_DONE_MS = 5 * 60_000
const DAY_COST_MS = 60_000

// Segment colours, by a project's place in the alphabetical list, so they stay put.
const BAR = 6
const BAR_DESKTOP = 10
// A round border (2), one cell of padding on each side, and the gear's room on the first row.
const BAND_FRAME = 4
const GEAR_CELLS = 3

// The desktop draws the widgets one step above the body size; the terminal has one size.
const DESKTOP_TEXT = 'heading' as const

// "Fri 16:00", when the weekly limit resets.
export const untilOf = (iso: string | undefined) => {
  const d = iso ? new Date(iso) : undefined
  if (d === undefined || Number.isNaN(d.getTime())) return 'Weekly'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// Whole percent: the meter itself is only read to the nearest point.
export const pct = (x: number) => `${Math.round(x)}%`

export const dayOf = (ms: number) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const fileUrl = (root: string) => `file://${root.startsWith('/') ? '' : '/'}${encodeURI(root)}`

// The dim dot between figures: a space each side, thin on the desktop, whose spaces draw wider.
export const sepOf = (surface: string) => (surface === 'desktop' ? '\u2009·\u2009' : ' · ')

// The effort to show next to the model: the last one a request carried (this session's, else the
// last chat's), then the configured level. It stays when the model changes.
async function effortOf($: EngineInterface, seenNow: string | null, lastStep: string | undefined) {
  const isLevel = (v: unknown): v is string => typeof v === 'string' && v !== '' && v !== 'default' && v !== 'auto' && v !== 'unset'
  const kept = await $.store.get('lastEffort').catch(() => undefined)
  const configured = await $.settings.read({ key: 'effortLevel' }).catch(() => undefined)
  const fromEnv = await $.env.get('CLAUDE_CODE_EFFORT_LEVEL').catch(() => undefined)
  return [seenNow, lastStep, kept, configured, fromEnv].find(isLevel)
}

// Asks the gateway for today's spend and cap, at most once a minute (a failure counts: a down gateway is
// not asked again at once). Not on the gateway, or no answer, leaves it null. Drawing never asks: it reads the atom.
export async function refreshDayCost($: EngineInterface) {
  const now = await $.clock.now()
  const kept = await read($, dayCost)
  if (kept !== null && now - kept.at < DAY_COST_MS) return
  // Claim the minute first: a refresh that overlaps this one does nothing.
  await update($, dayCost, () => ({ at: now, usd: null }))
  const env = ((await $.settings.read({ key: 'env' }).catch(() => undefined)) ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined)
  const baseUrl = str(env.ANTHROPIC_BASE_URL) ?? str(await $.env.get('ANTHROPIC_BASE_URL').catch(() => undefined))
  if (baseUrl === undefined || !isGateway(baseUrl)) return
  const token = str(env.ANTHROPIC_AUTH_TOKEN) ?? str(await $.env.get('ANTHROPIC_AUTH_TOKEN').catch(() => undefined))
  const day = await fetchDay(baseUrl, token, (url, init) => $.http.fetch(url, init), new Date(now))
  if (day !== null) await update($, dayCost, () => ({ at: now, usd: day.usd, ...(day.capUsd === undefined ? {} : { capUsd: day.capUsd }) }))
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const MODELS = ['sonnet', 'opus', 'haiku']

const sameModel = (a: string, b: string) => {
  const [x, y] = [a, b].map(id => id.toLowerCase())
  return x !== undefined && y !== undefined && (x.includes(y) || y.includes(x))
}

// "sonnet", "opus" or "haiku" for a model id ("claude-opus-5-5", "system.ai.claude-opus-5-5").
const baseOf = (id: string) => MODELS.find(m => id.toLowerCase().includes(m))

// A click on the model runs /model with the next one: what the person types, so the live session changes.
async function cycleModel($: EngineInterface, modelId: string) {
  const at = MODELS.indexOf(baseOf(modelId) ?? '')
  const next = MODELS[(at + 1) % MODELS.length] ?? 'sonnet'
  await $.command.run({ command: 'model', args: next }).catch((err: unknown) => $.ui.toast(`Model not changed: ${String(err)}`))
  $.ui.invalidate('ui.render')
}

const COMPACT_WINDOWS: readonly [number, string][] = [
  [200_000, '200k'],
  [400_000, '400k'],
  [600_000, '600k'],
  [800_000, '800k'],
  [1_000_000, '1m'],
]

// A click on the context runs /autocompact with the next window, saved for the model like the typed command.
// The command refuses while CLAUDE_CODE_AUTO_COMPACT_WINDOW is set, so a click on a session that has it unsets it first.
async function cycleCompact($: EngineInterface, now: number) {
  const [, arg] = COMPACT_WINDOWS.find(([size]) => size > now) ?? COMPACT_WINDOWS[0] ?? [0, '400k']
  await $.env.set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', undefined)
  await $.command.run({ command: 'autocompact', args: arg }).catch((err: unknown) => $.ui.toast(`Auto-compact not changed: ${String(err)}`))
  $.ui.invalidate('ui.render')
}

// A click on the effort runs /effort with the next level and draws it at once: the band otherwise
// shows the last request's effort until the next one is sent.
async function cycleEffort($: EngineInterface, now: string | undefined) {
  const at = now === undefined ? -1 : EFFORTS.indexOf(now)
  const next = EFFORTS[(at + 1) % EFFORTS.length] ?? 'high'
  await update($, lastEffort, () => next)
  $.ui.invalidate('ui.render')
  await $.command.run({ command: 'effort', args: next }).catch((err: unknown) => $.ui.toast(`Effort not changed: ${String(err)}`))
}

type Site = RenderInput<'AbovePrompt'> | RenderInput<'Pane'> | RenderInput<'PromptHint'>

type Meter = (emoji: string, label: string, share: number, alt: string) => JSX.Element

async function weekly($: EngineInterface, e: Site, meter: Meter) {
  const { Box, Text } = $.ui.resolve(e)
  const lim = await read($, limits)
  const L = await read($, ledger)
  const today = L?.byDay[dayOf(await $.clock.now())] ?? {}
  const week = lim?.week ?? L?.last ?? null
  if (week === null) return null

  // One bar for the whole weekly limit, cut into a coloured segment per project.
  const names = Object.keys(L?.byProject ?? {}).sort()
  const colorOf = (n: string) => pal().slices[names.indexOf(n) % pal().slices.length] as string
  const parts = Object.entries(L?.byProject ?? {}).sort((a, b) => b[1] - a[1])
  const tracked = parts.reduce((n, [, v]) => n + v, 0)
  const other = Math.max(0, week - tracked)
  const free = Math.max(0, 100 - Math.max(week, tracked))
  const legend: { name: string; v: number; color: string; note: string }[] = [
    ...parts.map(([name, v]) => ({
      name,
      v,
      color: colorOf(name),
      note: ` (today ${pct(today[name] ?? 0)})`,
    })),
    ...(other >= 0.05 ? [{ name: 'Not tracked', v: other, color: pal().other, note: '' }] : []),
    { name: 'Free', v: free, color: pal().free, note: '' },
  ]

  const bar = meter('📅', `${untilOf(L?.week)} ${pct(week)}`, week / 100, 'weekly limit')
  if (e.surface !== 'desktop') return bar
  // The split by project shows on hover.
  return (
    <Box key="weekly-bar">
      {bar}
      <Box
        position="absolute"
        top={-(legend.length + 2)}
        left={0}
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
  )
}

// The band's widgets; with isLive false they draw the same text with no buttons or links,
// for the settings pane's chips, where a press belongs to the chip.
export async function bandWidgets($: EngineInterface, e: Site, isLive: boolean) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Link, Text } = ui
  const size = e.surface === 'desktop' ? DESKTOP_TEXT : undefined
  const Svg = 'Svg' in ui ? ui.Svg : undefined
  // The most one widget may take; a wider one ends in "…" and the row wraps instead of overflowing.
  const sep = sepOf(e.surface)
  // The hint line under the prompt has no width of its own: the terminal's usual.
  const cap = Math.max(8, ('bodyColumns' in e.props ? e.props.bodyColumns : 100) - BAND_FRAME - GEAR_CELLS)
  const now = await $.clock.now()
  const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
  // The context counts toward the auto-compact window when it sits inside the model's window, as /context does.
  // Past it (a smaller window just chosen) the figure reads 209k/200k with a full red bar: the next prompt compacts.
  const compact = usage?.context.breakdown?.rawMaxTokens ?? Number(await $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW').catch(() => undefined))
  const ctxWindow = usage?.context.window
  const ctxUsed = usage?.context.tokens
  const ctxLimit =
    ctxWindow && compact > 0 && compact < ctxWindow ? compact : ctxWindow
  // The state holds this session's figures; the store what the last turn left, for a fresh session.
  const seen = readSeen(await $.store.get('seen').catch(() => undefined))
  const own = await read($, last)
  const l = own ?? seen.last
  const t = (await read($, turn)) ?? (await read($, lastTurn)) ?? seen.turn
  const all = await read($, agents)
  const current = await $.session.model().catch(() => '')
  const modelId = current || l?.model
  const effortLevel = await effortOf($, await read($, lastEffort), l?.effort)

  const pc = usage?.promptCache
  // The cache is the last request's model's: another model, chosen but not yet sent to, starts cold.
  const sentModel = own?.model ?? l?.model
  // The gateway names a request's model "system.ai.claude-opus-5-5", the session "claude-opus-5-5".
  const isOtherModel = sentModel !== undefined && !!modelId && !sameModel(sentModel, modelId)
  const cache = cacheView(
    {
      isWarm: (pc?.isWarm ?? false) && !isOtherModel,
      expiresAt: pc?.expiresAt,
      ttl: pc?.ttl ?? l?.ttl ?? '1h',
      ctxTokens: usage?.context.tokens ?? own?.ctx ?? 0,
      baseTokens: (await read($, baseTokens)) ?? 0,
      price: modelId ? priceOf(modelId) : null,
    },
    now,
  )

  // No brackets in the terminal, no native button chrome on a desktop: a plain Button around a card.
  const press = (key: string, label: string, onPress: () => unknown, body: JSX.Element) =>
    !isLive ? (
      body
    ) : (
      <Button key={key} plain label={label} onPress={onPress}>
        {e.surface === 'desktop' ? <Box>{body}</Box> : body}
      </Button>
    )
  const toggleHint = () => update($, hintShown, v => !v)

  // A figure and a bar in one level colour, as the context draws it: the desktop a thin rounded bar,
  // the terminal solid runs of spaces.
  // With `click`, only the figure is the button, so the highlight sits on it alone.
  const meter = (emoji: string, label: string, share: number, alt: string, click?: { key: string; label: string; run: () => unknown }, tint?: string, barCells?: number) => {
    const cellCount = barCells ?? (e.surface === 'terminal' ? BAR : BAR_DESKTOP)
    const filled = Math.min(cellCount, Math.round(share * cellCount))
    const on = Array.from({ length: cellCount }, (_, i) => i < filled)
    const color = tint ?? levelColor(share)
    const figure = <Text size={size} color={color}>{label}</Text>
    const bar =
      Svg && e.surface === 'desktop'
        ? [<Svg key="bar" source={barSvg(on, color)} alt={alt} width={cellCount * CELL_PX} />]
        : barRuns(e.surface, on, color).map((run, i) => (
            <Text size={size} key={`${alt}-bar-${i}`} color={run.color} backgroundColor={run.backgroundColor} dimColor={run.dim}>
              {run.text}
            </Text>
          ))
    if (click !== undefined && isLive) {
      return (
        <Box flexDirection="row">
          <Text size={size}>{emoji} </Text>
          {press(click.key, click.label, click.run, figure)}
          <Text size={size}> </Text>
          {bar}
        </Box>
      )
    }
    if (Svg && e.surface === 'desktop') {
      return (
        <Box>
          <Text size={size} wrap="truncate-end">
            {emoji} {figure}{' '}
          </Text>
          {bar}
        </Box>
      )
    }
    return (
      <Text size={size} wrap="truncate-end">
        {emoji} {figure}{' '}
        {bar}
      </Text>
    )
  }

  // The plan line: a running plan, and a finished one for 5 minutes; nothing otherwise.
  // With `sample`, the settings pane's preview, a plan drawn as the band draws one.
  const planLine = async (sample?: { done: number; total: number; step?: string; at: number }) => {
    const plan = sample ?? (await read($, mainPlan))
    if (plan === null || plan.total <= 0) return null
    if (now - plan.at > (plan.done >= plan.total ? PLAN_DONE_MS : PLAN_STALE_MS)) return null
    // A bar twice the others' length, the step one space after it; the step is what gets cut.
    const bar = meter('📋', `${Math.min(plan.done, plan.total)}/${plan.total}`, Math.min(1, plan.done / plan.total), 'plan', undefined, pal().saved, 2 * (e.surface === 'terminal' ? BAR : BAR_DESKTOP))
    return (
      <Box flexDirection="row" justifyContent="flex-start" gap={0} width={cap}>
        {bar}
        <Text size={size} wrap="truncate-end">{plan.step ? ` ${plan.step}` : ''}</Text>
      </Box>
    )
  }

  const widget = async (id: WidgetId) => {
    switch (id) {
      case 'cacheTimer': {
        const left = (pc?.expiresAt ?? now) - now
        const color = !cache.warm ? pal().cold : left < 60_000 ? pal().levelWarn : pal().saved
        return press('cacheTimer', cache.timer, toggleHint, <Text size={size} color={color} wrap="truncate-end">{cache.timer}</Text>)
      }
      case 'cachePrice': {
        if (cache.price === '' || (!cache.warm && (usage?.context.tokens ?? own?.ctx ?? 0) === 0)) return null
        const [from, to] = cache.price.split(' → ')
        const body =
          cache.warm && to !== undefined ? (
            <Text size={size} dimColor wrap="truncate-end">
              {from} → <Text size={size} color={pal().saved} bold>{to}</Text>
            </Text>
          ) : (
            <Text size={size} dimColor wrap="truncate-end">{cache.price}</Text>
          )
        return press('cachePrice', cache.price, toggleHint, body)
      }
      case 'ctx': {
        if (ctxUsed === undefined || !ctxLimit) return null
        return meter('🧠', `${k(ctxUsed)}/${k(ctxLimit)}`, ctxUsed / ctxLimit, 'context', {
          key: 'ctx',
          label: 'Next auto-compact window',
          run: () => cycleCompact($, compact),
        })
      }
      case 'model': {
        if (!modelId) return null
        const m = modelLabel(modelId)
        const eff = effortLabel(effortLevel, false)
        // "Sonnet 5.5 High" gives up its effort a letter at a time, then the model's own letters.
        const [name, effort] = fitPair(m.name, eff.text, cap - cells('✨ '))
        const nameBody = <Text size={size} color={m.color}>{name}</Text>
        const effortBody =
          effort === '' ? null : (
            <Text size={size} color={eff.color} bold={eff.bold}>
              {effort}
            </Text>
          )
        return (
          <Box flexDirection="row">
            <Text size={size}>✨ </Text>
            {press('model', 'Next model', () => cycleModel($, modelId), nameBody)}
            {effortBody === null ? null : <Text size={size}> </Text>}
            {effortBody === null ? null : press('effort', 'Next effort', () => cycleEffort($, effortLevel), effortBody)}
          </Box>
        )
      }
      case 'agents': {
        const recent = recentAgents(all, now)
        const c = counts(recent, now)
        const parts = tally(c, true)
        const open = () => $.ui.open({ id: 'dashboard-agents', title: 'Dashboard agents' })
        // With none to count it stays, counts and colours as ever, so the pane is a press away.
        if (Object.keys(recent).length === 0) {
          const label = `🤖 ${parts.map(p => p.text).join(' ')}`
          return press(
            'agents',
            label,
            open,
            <Text size={size} wrap="truncate-end">
              🤖
              {parts.map(p => (
                <Text size={size} key={p.text} color={p.color} bold={p.bold}>
                  {` ${p.text}`}
                </Text>
              ))}
            </Text>,
          )
        }
        const label = `🤖 ${parts.map(p => p.text).join(' ')}  💵 ${usd(c.usd)}  ${k(c.tokens)}`
        return press(
          'agents',
          label,
          open,
          <Text size={size} wrap="truncate-end">
            🤖
            {parts.map(p => (
              <Text size={size} key={p.text} color={p.color} bold={p.bold}>
                {` ${p.text}`}
              </Text>
            ))}
            {'  '}💵 {usd(c.usd)}
            <Text size={size} dimColor>{'  '}{k(c.tokens)}</Text>
          </Text>,
        )
      }
      case 'lastPrompt':
        if (!t) return null
        return (
          <Text size={size} wrap="truncate-end">
            {`🔁${t.steps} 💬${k(t.outTokens)} 🔧${k(t.resultTokens)}${t.usd === null ? '' : ` 💵${usd(t.usd)}`}`}
          </Text>
        )
      case 'project': {
        const root = (await $.session.root().catch(() => '')).replace(/\\/g, '/')
        const name = root.split('/').filter(Boolean).pop()
        if (name === undefined) return null
        const shown = fit(name, cap - cells('📁 '))
        return isLive && e.surface !== 'desktop' ? <Link href={fileUrl(root)} label={`📁 ${shown}`} /> : <Text size={size}>📁 {shown}</Text>
      }
      case 'hint': {
        if (usage?.cost === undefined) return null
        return (
          <Text size={size} key="hint" wrap="truncate-end">
            <Text size={size} dimColor>session </Text>
            {usd(usage.cost.usd)}
            <Text size={size} dimColor> · cache saved </Text>
            <Text size={size} color={pal().saved}>{usd(await read($, cacheSaved))}</Text>
          </Text>
        )
      }
      case 'dayCost': {
        const day = await read($, dayCost)
        if (day === null || day.usd === null) return null
        const money = `$${day.usd.toFixed(2)}`
        // A positive cap draws the budget as a meter like the context's; with none, just the figure.
        const cap = day.capUsd !== undefined && day.capUsd > 0 ? day.capUsd : undefined
        if (cap === undefined) {
          return (
            <Text size={size} wrap="truncate-end">
              💰 <Text size={size} color={levelColor(0)}>{money}</Text>
            </Text>
          )
        }
        return meter('💰', `${money}/$${Math.round(cap)}`, day.usd / cap, 'day cost')
      }
      case 'weekly':
        return isLive ? weekly($, e, meter) : meter('📅', 'Fri 16:00 42%', 0.42, 'weekly limit')
    }
  }
  return { widget, press, planLine }
}

export async function renderBand($: EngineInterface, e: RenderInput<'AbovePrompt'> | RenderInput<'PromptHint'>) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const settings = normalizeSettings(await $.store.get('settings').catch(() => undefined))
  await applyAppearance($, settings.appearance)
  const { widget, press, planLine } = await bandWidgets($, e, true)

  const layout = bandLines(settings)
  const rows = []
  // The plan is a line of its own on top, whatever the layout.
  if (settings.plan) {
    const plan = await planLine()
    if (plan !== null) rows.push(<Box key="plan-row">{plan}</Box>)
  }
  if ((await read($, hintShown)) && !layout.flat().includes('hint')) {
    const hint = await widget('hint')
    if (hint !== null) rows.push(<Box key="hint-row">{hint}</Box>)
  }
  let hasLine = false
  for (const [i, row] of layout.entries()) {
    const shown = []
    for (const id of row) {
      const w = await widget(id)
      if (w !== null) shown.push(w)
    }
    if (shown.length === 0) continue
    const isFirst = !hasLine
    hasLine = true
    const gear = isFirst
        ? [
            <Box key="spacer" flexGrow={1} />,
            <Button key="gear" label="⚙" plain onPress={() => $.ui.open({ id: 'dashboard-settings', title: 'Dashboard settings' })} />,
          ]
        : []
    rows.push(
      <Box key={`row-${i}`} flexWrap="wrap">
        {shown.map((w, j) => (
          <Box key={`w-${j}`} flexShrink={1} minWidth={0}>
            {w}
            {j === shown.length - 1 ? null : <Text dimColor>{sepOf(e.surface)}</Text>}
          </Box>
        ))}
        {gear}
      </Box>,
    )
  }
  if (rows.length === 0) return <Box />

  // The desktop band already sits in the app's own panel, so it draws no frame of its own.
  return (
    <Box flexDirection="column" {...(e.surface === 'desktop' ? { mono: true } : { paddingX: 1, ...frame(e.surface) })}>
      {rows}
    </Box>
  )
}
