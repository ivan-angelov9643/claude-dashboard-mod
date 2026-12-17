import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { applyAppearance } from '../lib/appearance'
import { counts, promptGroups, stateOf, tree } from '../lib/agents'
import type { AgentRec, AgentState, Agents, PromptGroup, TreeItem } from '../lib/agents'
import { DESKTOP_BARS, fitRow } from '../lib/fit'
import type { Widths } from '../lib/fit'
import { cells, clock, effortLabel, fit, k, mmss, modelLabel, usd } from '../lib/format'
import { pal } from '../lib/palette'
import { normalizeSettings } from '../lib/settings'
import type { Settings } from '../lib/settings'
import { accent, barColor, barRuns, barSvg, frame, stateEmoji, tally } from './look'

// The same keys register.tsx writes.
const agents = atom({ plugin: 'usage-dashboard', key: 'agents' } as const, {})
const prompts = atom({ plugin: 'usage-dashboard', key: 'prompts' } as const, {})

const FILTERS = [
  ['all', 'All'],
  ['running', 'Running'],
  ['failed', 'Failed'],
  ['finished', 'Finished'],
] as const
const SORTS = ['started', 'cost', 'tokens', 'elapsed'] as const
// The stop button: a dim square, as the mockup draws it. "asked" takes its place once it is sent.
const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1)
const STOP_ICON = '■'
const STOP_CELLS = 2
const ASKED_CELLS = 5
const STOP_TEXT = 'Please stop now and report what you have so far.'
// A round border (2) and one cell of padding on the right; the icon sits against the left border.
const FRAME_CELLS = 4
// An elapsed-time cell and its margin.
const TIME_CELLS = 7
const SWEEP = 3
const ENDED: readonly AgentState[] = ['done', 'failed', 'stopped']
const STOPPABLE: readonly AgentState[] = ['running', 'waiting', 'stuck']

// What the person opened in this pane; it is not kept across a reload.
const expanded = new Set<string>()
// The prompts whose agents are hidden; a click on the prompt line toggles it.
const collapsed = new Set<number>()

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

// `n` cells (fit.ts BAR_MAX unless squeezed): the plan's share, a moving 3-cell sweep while it runs without one, full once ended.
const barOf = (r: AgentRec, state: AgentState, now: number, n: number): boolean[] => {
  const on = (i: number) => {
    if (ENDED.includes(state)) return true
    if (r.plan && r.plan.total > 0) return i < Math.round((n * Math.min(r.plan.done, r.plan.total)) / r.plan.total)
    if (state !== 'running') return false
    const at = Math.floor(now / 1000) % n
    return (i - at + n) % n < Math.min(SWEEP, Math.ceil(n / 2))
  }
  return Array.from({ length: n }, (_, i) => on(i))
}

const elapsedOf = (r: AgentRec, now: number) => {
  const ms = (r.endedAt ?? now) - r.startedAt
  return ms >= 3_600_000 ? clock(ms) : mmss(ms)
}

const detailsOf = (r: AgentRec, cols: number) => {
  const lines: [string, string][] = [['task', r.title]]
  if (r.workflow) lines.push(['flow', r.workflow])
  if (r.needs) lines.push(['needs', r.needs])
  if (r.plan?.step) lines.push(['step', r.plan.step])
  if (r.lastTool) lines.push(['tool', `${r.lastTool.name}${r.lastTool.summary ? `: ${r.lastTool.summary}` : ''}`])
  if (r.answer) lines.push([r.endedAt === undefined ? 'doing' : 'answer', r.answer])
  return lines.map(([name, text]) => fit(`${name}: ${oneLine(text)}`, cols))
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>

export type CardOptions = {
  ui: Ui
  surface: string
  rec: AgentRec
  depth: number
  state: AgentState
  now: number
  // The columns inside the card's frame, and the widths of its second line.
  room: number
  rf: Settings['rowFields']
  w: Widths
  stopCells: number
  isOpen: boolean
  // Without these the card is only drawn: no row button, no stop button.
  onToggle?: () => void
  canStop?: boolean
  onStop?: () => unknown
}

const KIND_SHORT: Record<string, string> = { background: 'bg', teammate: 'mate', workflow: 'flow' }

// One agent's card: a title line, and a line of the row fields the settings keep on.
export function agentCard(o: CardOptions) {
  const { ui, surface, rec, depth, state, now, room, rf, w, stopCells } = o
  const { Box, Button, Text } = ui
  const Svg = 'Svg' in ui ? ui.Svg : undefined
  const id = rec.id
  const pressable = (child: JSX.Element) =>
    o.onToggle ? (
      <Button key={`row-${id}`} plain onPress={o.onToggle}>
        {child}
      </Button>
    ) : (
      child
    )

  // One fixed-width cell; an empty text keeps its cells so the columns line up.
  const cell = (
    key: string,
    width: number,
    text: string,
    o: { right?: boolean; color?: string; bold?: boolean; dim?: boolean; shrink?: boolean } = {},
  ) =>
    width > 0 ? (
      <Box key={key} width={width} flexShrink={o.shrink ? 1 : 0} minWidth={o.shrink ? 0 : undefined} justifyContent={o.right ? 'flex-end' : 'flex-start'}>
        {text === '' ? null : (
          <Text color={o.color} bold={o.bold} dimColor={o.dim} wrap="truncate-end">
            {fit(text, width)}
          </Text>
        )}
      </Box>
    ) : null
  // The desktop draws a thin rounded bar; the terminal ▰▱ glyphs, with a real space (barSep) after them.
  const barCell = (key: string, width: number, on: boolean[], color: string) =>
    width > 0 ? (
      <Box key={key} width={width} flexShrink={0}>
        {Svg && surface === 'desktop' ? (
          <Svg source={barSvg(on, color)} alt="progress" />
        ) : (
          barRuns(surface, on, color).map((run, i) => (
            <Text key={`${key}-${i}`} color={run.color} backgroundColor={run.backgroundColor}>
              {run.text}
            </Text>
          ))
        )}
      </Box>
    ) : null
  const spacer = (key: string, width: number) => (width > 0 ? <Box key={key} width={width} flexShrink={0} /> : null)

  const indent = '  '.repeat(depth) + (depth > 0 ? '└ ' : '')
  const model = rec.model ? modelLabel(rec.model) : undefined
  const effort = effortLabel(rec.effort, true)
  const title = oneLine(rec.title)
  // The icon, a space, and what follows the title: a space and the tag, the time, the button.
  const left = room - cells(indent) - 3 - (rf.elapsed ? TIME_CELLS : 0) - (stopCells > 0 ? stopCells + 1 : 0)
  // The title shrinks first, down to a few cells; then the tag goes short ("bg"), then to "b…".
  const titleMin = Math.min(cells(title), 8)
  const tagFull = rec.kind === 'subagent' ? '' : rec.kind
  const tag = tagFull !== '' && left - cells(tagFull) - 1 < titleMin ? (KIND_SHORT[rec.kind] ?? tagFull) : tagFull
  const tagW = tag === '' ? 0 : Math.max(2, Math.min(cells(tag), left - titleMin - 1))
  const titleW = Math.max(1, left - (tagW > 0 ? tagW + 1 : 0))

  const line1 = (
    // A pressable row's button already draws one cell before its content.
    <Box key={`l1-${id}`} marginLeft={o.onToggle ? 0 : 1}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        {pressable(
          <Box flexGrow={1} minWidth={0} width={surface === 'desktop' ? room - (stopCells > 0 ? stopCells + 1 : 0) : undefined}>
            {indent === '' ? null : <Box flexShrink={0}><Text dimColor>{indent}</Text></Box>}
            <Box width={2} flexShrink={0}><Text>{stateEmoji[state]}</Text></Box>
            <Box flexGrow={surface === 'desktop' ? 0 : 1} flexShrink={1} minWidth={0} marginLeft={1}>
              <Text wrap="truncate-end">{fit(title, titleW)}</Text>
            </Box>
            {tag === '' ? null : (
              <Box flexShrink={0} marginLeft={1}>
                <Text dimColor wrap="truncate-end">{fit(tag, tagW)}</Text>
              </Box>
            )}
            {surface === 'desktop' ? <Box flexGrow={1} /> : null}
            {rf.elapsed ? (
              <Box width={6} flexShrink={0} marginLeft={1} justifyContent="flex-end"><Text>{elapsedOf(rec, now)}</Text></Box>
            ) : null}
          </Box>,
        )}
      </Box>
      {stopCells === 0 ? null : (
        <Box width={stopCells} flexShrink={0} marginLeft={1}>
          {o.canStop && o.onStop && !rec.stopRequested ? (
            <Button key={`stop-${id}`} plain label="Stop" onPress={o.onStop}>
              <Text dimColor>{STOP_ICON}</Text>
            </Button>
          ) : rec.stopRequested && !rec.endedAt ? (
            <Text dimColor wrap="truncate-end">{fit('asked', stopCells)}</Text>
          ) : null}
        </Box>
      )}
    </Box>
  )

  const line2 = (
    <Box key={`l2-${id}`} marginLeft={1}>
      {spacer(`indent-${id}`, w.indent)}
      {cell(`model-${id}`, w.model, model?.name ?? '', { color: model?.color, shrink: true })}
      {spacer(`sep-${id}`, w.sep)}
      {cell(`effort-${id}`, w.effort, effort.text, { right: true, color: effort.color, bold: effort.bold })}
      <Box key={`gap-${id}`} flexGrow={1} flexShrink={1} minWidth={w.gap} />
      {barCell(`bar-${id}`, w.bar, barOf(rec, state, now, w.bar), barColor(state))}
      {spacer(`barsep-${id}`, w.barSep)}
      {cell(`tokens-${id}`, w.tokens, rec.tokens > 0 ? k(rec.tokens) : '', { right: true })}
      {cell(`cost-${id}`, w.cost, usd(rec.usd), { right: true })}
    </Box>
  )

  return (
    <Box key={`item-${id}`} flexDirection="column" paddingRight={1} {...frame(surface)}>
      {line1}
      {line2}
      {o.isOpen ? (
        <Box flexDirection="column" marginLeft={3}>
          {detailsOf(rec, room - 3).map((t, i) => (
            <Text key={`d-${id}-${i}`} dimColor wrap="truncate-end">{t}</Text>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}

// A running agent as a sample, drawn as a real card with the given row fields: what the settings pane
// previews. `columns` is the width of the body it sits in.
export function sampleAgentCard($: EngineInterface, e: { surface: string }, columns: number, rf: Settings['rowFields'], now: number) {
  const ui = $.ui.resolve(e as never)
  const rec: AgentRec = {
    id: 'sample',
    title: 'Read the code',
    type: 'general-purpose',
    kind: 'background',
    model: 'claude-opus-5-5',
    effort: 'high',
    promptIndex: 1,
    startedAt: now - 83_000,
    lastStepAt: now,
    status: 'running',
    steps: 6,
    tokens: 12_345,
    usd: 0.42,
    plan: { done: 2, total: 5, step: 'Reading' },
  }
  const room = columns - FRAME_CELLS
  const w = fitRow(room, rf, cells(modelLabel(rec.model ?? '').name), cells(effortLabel(rec.effort, true).text), e.surface === 'desktop' ? DESKTOP_BARS : undefined)
  return agentCard({ ui, surface: e.surface, rec, depth: 0, state: 'running', now, room, rf, w, stopCells: 0, isOpen: false })
}

export async function renderAgentsPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const Select = 'Select' in ui ? ui.Select : undefined
  const now = await $.clock.now()
  const settings = normalizeSettings(await $.store.get('settings').catch(() => undefined))
  await applyAppearance($, settings.appearance)
  const everyone = await read($, agents)
  const texts = await read($, prompts)
  const save = (s: Settings) => $.store.set('settings', s)

  const groups = promptGroups(everyone)
  const drawn = groups
    .map(group => ({ group, items: tree(group.agents, { filter: settings.filter, sort: settings.sort }, now) }))
    .filter(g => g.items.length > 0)
  const shown = drawn.flatMap(g => g.items)

  const room = e.props.bodyColumns - FRAME_CELLS
  const maxModel = Math.max(0, ...shown.map(({ rec }) => (rec.model ? cells(modelLabel(rec.model).name) : 0)))
  const maxEffort = Math.max(0, ...shown.map(({ rec }) => cells(effortLabel(rec.effort, true).text)))
  const rf = settings.rowFields
  const w = fitRow(
    room,
    {
      model: rf.model && maxModel > 0,
      effort: rf.effort && maxEffort > 0,
      progress: rf.progress,
      tokens: rf.tokens,
      cost: rf.cost,
    },
    maxModel,
    maxEffort,
    e.surface === 'desktop' ? DESKTOP_BARS : undefined,
  )

  const isStoppable = (r: AgentRec) =>
    (r.kind === 'background' || r.kind === 'teammate') && STOPPABLE.includes(stateOf(r, now, everyone))
  const hasStop = shown.some(({ rec }) => isStoppable(rec))
  const hasAsked = shown.some(({ rec }) => rec.stopRequested && !rec.endedAt)
  const stopCells = !hasStop ? 0 : hasAsked ? ASKED_CELLS : STOP_CELLS

  const row = ({ rec, depth }: TreeItem) => {
    const id = rec.id
    return agentCard({
      ui,
      surface: e.surface,
      rec,
      depth,
      state: stateOf(rec, now, everyone),
      now,
      room,
      rf,
      w,
      stopCells,
      isOpen: expanded.has(id),
      onToggle: () => {
        if (!expanded.delete(id)) expanded.add(id)
        $.ui.invalidate('ui.render')
      },
      canStop: isStoppable(rec),
      onStop: async () => {
        const sent = await $.session.send({ to: { agentId: id }, text: STOP_TEXT })
        if (sent.isDelivered) {
          await update($, agents, a => {
            const r = a[id]
            return r ? { ...a, [id]: { ...r, stopRequested: true } } : a
          })
          $.ui.invalidate('ui.render')
        }
      },
    })
  }

  // Only the counts above zero, each in its own colour, then the cost.
  const parts = (n: ReturnType<typeof counts>) => tally(n, true).filter(p => !p.text.startsWith('0'))
  const summary = (n: ReturnType<typeof counts>) => [...parts(n).map(p => p.text), usd(n.usd)].join(' ')

  const header = ({ promptIndex, agents: members }: PromptGroup) => {
    const text = promptIndex === 0 ? 'earlier agents' : (texts[String(promptIndex)]?.text ?? `prompt ${promptIndex}`)
    const n = counts(members, now)
    const sum = summary(n)
    const isShut = collapsed.has(promptIndex)
    const toggle = () => {
      if (!collapsed.delete(promptIndex)) collapsed.add(promptIndex)
      $.ui.invalidate('ui.render')
    }
    return (
      <Button key={`group-${promptIndex}`} plain label={`${isShut ? 'Expand' : 'Collapse'} ${oneLine(text)}`} onPress={toggle}>
        <Box>
          <Box flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
            <Text dimColor>{isShut ? '▸' : '▾'}</Text>
            <Text color={accent()} wrap="truncate-end">{fit(`💬 ${oneLine(text)}`, Math.max(3, e.props.bodyColumns - cells(sum) - 3))}</Text>
          </Box>
          <Box flexShrink={0} marginLeft={1}>
            <Text>
              {parts(n).map(p => (
                <Text key={p.text} color={p.color} bold={p.bold}>{`${p.text} `}</Text>
              ))}
              <Text dimColor>{usd(n.usd)}</Text>
            </Text>
          </Box>
        </Box>
      </Button>
    )
  }


  const pickSort = (v: string) => save({ ...settings, sort: SORTS.find(x => x === v) ?? settings.sort })
  // The terminal's options are words: the chosen one in the accent and bold, as the settings draw them.
  const option = (key: string, label: string, isOn: boolean, onPress: () => unknown) => (
    <Button key={key} plain label={label} onPress={onPress}>
      <Text color={isOn ? accent() : undefined} bold={isOn}>{label}</Text>
    </Button>
  )
  // A caption, then the options of one set, on one line.
  const optionRow = (key: string, caption: string, options: JSX.Element[]) => (
    <Box key={key} columnGap={2} flexWrap="wrap">
      <Text dimColor>{caption}</Text>
      {options}
    </Box>
  )
  return (
    <Box flexDirection="column">
      <Box key="frame" flexDirection="column" borderStyle="round" borderColor={pal().edge} paddingX={1}>
        {optionRow(
          'filter',
          'FILTER',
          FILTERS.map(([f, label]) => option(`filter-${f}`, label, settings.filter === f, () => save({ ...settings, filter: f }))),
        )}
        {optionRow(
          'sort',
          'SORT',
          SORTS.map(v => option(`sort-${v}`, cap(v), settings.sort === v, () => pickSort(v))),
        )}
      </Box>
      {drawn.length === 0 ? <Text dimColor>No agents yet.</Text> : null}
      {drawn.flatMap(g => [header(g.group), ...(collapsed.has(g.group.promptIndex) ? [] : g.items.map(row))])}
    </Box>
  )
}
