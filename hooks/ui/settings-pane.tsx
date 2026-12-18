import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { applyAppearance } from '../lib/appearance'
import { bandLines, layoutOf, moveWidget, normalizeSettings, toggleWidget } from '../lib/settings'
import type { AlertKind, Settings, WidgetId, Way } from '../lib/settings'
import { sampleAgentCard } from './agents-pane'
import { bandWidgets, sepOf } from './band'
import { sampleOf, segmentsOf } from './chip-segments'
import type { PaneId } from './chip-segments'
import type { Segment } from './chip-segments'
import { cells, effortLabel, k, mmss, modelLabel, usd } from '../lib/format'
import { pal } from '../lib/palette'
import { accent, barColor, barRuns, barSvg, frame } from './look'

const tabAtom = atom({ plugin: 'dashboard', key: 'settingsTab' } as const, 'band')
const pickedAtom = atom({ plugin: 'dashboard', key: 'pickedWidget' } as const, null)
// The settings being edited, null until a first change. Only Save writes them to the store, so the
// band keeps the saved ones until then.
const pickedFieldAtom = atom({ plugin: 'dashboard', key: 'pickedField' } as const, null)
const draftAtom = atom({ plugin: 'dashboard', key: 'settingsDraft' } as const, null)

const PANE = 'dashboard-settings'

const TABS = [
  ['band', 'Band'],
  ['rows', 'Agents'],
  ['behavior', 'Notifications'],
] as const

const PRESET_CHIPS = [
  ['full', 'Full'],
  ['compact', 'Compact'],
  ['minimal', 'Minimal'],
  ['custom', 'Custom'],
] as const

// The chip's caption, and what the widget shows, for the line under the chips.
const WIDGETS: [PaneId, string, string][] = [
  ['cacheTimer', 'Cache timer', 'Time left on the prompt cache. Warm: the next prompt is cheap. Cold: full price. Click: session cost line.'],
  ['cachePrice', 'Cache price', 'Next prompt cost, then with a warm cache. Click: session cost line.'],
  ['ctx', 'Context', 'Context tokens out of the auto-compact window, as a bar (yellow, then red). Click: next window, 200k to 1M. Past it, the next prompt compacts.'],
  ['model', 'Model', 'Model and effort. Click the model: next one (Sonnet, Opus, Haiku). Click the effort: next level, low to max.'],
  ['agents', 'Agents', 'Subagents: ▶ running, ! need you, ✓ done, ✗ failed, with cost and tokens. Click: agents pane.'],
  ['lastPrompt', 'Last prompt', 'Last prompt: 🔁 steps, 💬 output tokens, 🔧 tool-result tokens, 💵 cost.'],
  ['project', 'Project', 'Project folder name. Click (terminal): open the folder.'],
  ['hint', 'Session cost', 'Session cost and what the cache saved.'],
  ['weekly', 'Weekly', 'Weekly limit used: reset day and time, percent, bar. Hidden without a limit.'],
  ['dayCost', 'Day cost', 'Gateway spend today against the daily cap, as a bar. Gateway only.'],
  ['plan', 'Plan bar', 'Plan progress on its own line above the band: n/m, bar, current step. Shows while the chat runs a plan, stays 5 min after it ends, and a new prompt clears it. Fixed place: on/off only.'],
]

// The chip's caption, and what the field shows on an agent's card.
const ROW_FIELDS: [keyof Settings['rowFields'], string, string][] = [
  ['model', 'Model', 'Agent model, in its colour.'],
  ['effort', 'Effort', 'Agent effort, low to max, from its last request.'],
  ['progress', 'Progress', 'Step bar: the plan\'s share if reported, a sweep while it works, full when done.'],
  ['tokens', 'Tokens', 'Output tokens written, like 12k.'],
  ['cost', 'Cost', 'Cost so far, USD.'],
  ['elapsed', 'Time', 'Run time, m:ss, top right of the card.'],
]

const ALERTS: [AlertKind, string][] = [
  ['reply', '✅ Claude replied'],
  ['agentDone', '✅ Agent done'],
  ['agentFailed', '❌ Agent failed'],
  ['needs', '✋ Needs you'],
  ['stuck', '⚠️ Stuck'],
  ['allDone', '🎉 All agents done'],
  ['stopped', '⏹️ Stopped'],
]

const nameOf = (id: PaneId) => WIDGETS.find(([w]) => w === id)?.[1] ?? id
const helpOf = (id: PaneId) => WIDGETS.find(([w]) => w === id)?.[2] ?? ''
const fieldOf = (id: unknown) => ROW_FIELDS.find(([f]) => f === id)?.[0]
const FIELD_IDS: string[] = ROW_FIELDS.map(([f]) => f)

async function savedSettings($: EngineInterface) {
  return normalizeSettings(await $.store.get('settings').catch(() => undefined))
}

// What the pane shows and edits: the draft, or the saved settings while nothing is changed.
async function currentDraft($: EngineInterface) {
  const draft = await read($, draftAtom)
  return draft === null ? savedSettings($) : normalizeSettings(draft)
}

async function setDraft($: EngineInterface, s: Settings) {
  await update($, draftAtom, () => s)
}

async function editDraft($: EngineInterface, change: (s: Settings) => Settings) {
  await setDraft($, change(await currentDraft($)))
}

// The agents pane owns the filter and the sort: a save never takes them back.
const isSame = (a: Settings, b: Settings) =>
  JSON.stringify({ ...a, filter: '', sort: '' }) === JSON.stringify({ ...b, filter: '', sort: '' })

export async function discardDraft($: EngineInterface) {
  await update($, draftAtom, () => null)
}

async function saveDraft($: EngineInterface) {
  const [saved, draft] = [await savedSettings($), await currentDraft($)]
  await $.store.set('settings', { ...draft, filter: saved.filter, sort: saved.sort })
  await discardDraft($)
  $.ui.invalidate('ui.render')
}

// Moves one widget of the draft, or switches it on or off where it stands.
async function moveBy($: EngineInterface, id: WidgetId, way: Way | 'toggle') {
  const s = await currentDraft($)
  return setDraft($, way === 'toggle' ? toggleWidget(s, id) : moveWidget(s, id, way))
}

// Space on a field chip: switches the row field of the draft on or off.
async function toggleField($: EngineInterface, id: string) {
  const field = fieldOf(id)
  if (field) await editDraft($, s => ({ ...s, rowFields: { ...s.rowFields, [field]: !s.rowFields[field] } }))
}

// What each option's region (settings-option.tsx) runs when pressed, by its element key; redrawn with the pane.
const optionHandlers = new Map<string, () => unknown>()

// What a chip (settings-chip.tsx) posts: a click on it, or a key while it holds them.
export async function onSettingsMessage($: EngineInterface, e: { requestId: string; element?: string; data?: unknown }) {
  if (e.requestId !== PANE) return
  const { type, way } = (e.data ?? {}) as { type?: unknown; way?: unknown }
  const widget = e.element?.startsWith('w-') ? e.element.slice(2) : undefined
  const item = e.element?.startsWith('f-') ? e.element.slice(2) : undefined
  if (type === 'save') return saveDraft($)
  if (type === 'cancel') return discardDraft($)
  if (item !== undefined && fieldOf(item)) {
    // The keys stay with the chip last clicked: they act on the field picked since, not on that one.
    const stored = await read($, pickedFieldAtom)
    const was = fieldOf(stored)
    const cur = type === 'select' || was === undefined ? item : was
    if (cur !== was) await update($, pickedFieldAtom, () => cur)
    if (type === 'toggle') await toggleField($, cur)
    else if (type === 'step' && (way === 'left' || way === 'right')) {
      const next = FIELD_IDS[Math.min(Math.max(FIELD_IDS.indexOf(cur) + (way === 'left' ? -1 : 1), 0), FIELD_IDS.length - 1)]!
      await update($, pickedFieldAtom, () => next)
    }
    return
  }
  if (type === 'press' && e.element !== undefined) return void optionHandlers.get(e.element)?.()
  const id = WIDGETS.find(([w]) => w === widget)?.[0]
  if (id === undefined) return
  await update($, pickedAtom, () => id)
  // The plan bar has a switch and no place: the arrows do nothing to it.
  if (id === 'plan') {
    if (type === 'toggle') await editDraft($, s => ({ ...s, plan: !s.plan }))
    return
  }
  if (type === 'step' && (way === 'up' || way === 'down' || way === 'left' || way === 'right')) await moveBy($, id, way)
  else if (type === 'toggle') await moveBy($, id, 'toggle')
}

export async function renderSettingsPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const isDesktop = e.surface === 'desktop'
  const Svg = 'Svg' in ui ? ui.Svg : undefined
  // Where the surface has Client regions (the terminal, the desktop app), each chip is one, so a
  // click on it also gives it the arrows. Elsewhere the chips are the pane's own buttons.
  const Client = (e.surface === 'terminal' || e.surface === 'desktop') && 'Client' in ui ? ui.Client : undefined
  const settings = await currentDraft($)
  // The pane previews the draft, so it draws in the draft's colours.
  await applyAppearance($, settings.appearance)
  const isDirty = !isSame(settings, await savedSettings($))
  const tab = await read($, tabAtom)
  const picked = await read($, pickedAtom)
  const { widget, planLine } = await bandWidgets($, e, false)
  const edit = (change: (s: Settings) => Settings) => () => void editDraft($, change)

  // One of a set, or a toggle: the label in the accent when on, a check `[x]` only for toggles.
  // Options are never dim: dim is for captions.
  const choice = (key: string, label: string, isOn: boolean, onPress: () => unknown, isCheck = false) => {
    if (Client) {
      optionHandlers.set(`o-${key}`, onPress)
      return <Client key={`o-${key}`} module="./settings-option.tsx" props={{ label, isOn, isCheck, color: accent() }} />
    }
    return (
      <Button key={key} plain label={label} onPress={onPress}>
        <Text color={isOn ? accent() : undefined} bold={isOn}>
          {isCheck ? `${isOn ? '[x]' : '[ ]'} ${label}` : label}
        </Text>
      </Button>
    )
  }
  // A caption, then the options of one set, on a row.
  const optionRow = (key: string, caption: string, options: JSX.Element[]) => (
    <Box key={key} columnGap={2} flexWrap="wrap">
      <Text dimColor>{caption}</Text>
      {options}
    </Box>
  )
  // One rounded box holding captioned rows: the caption, then its options, on one line.
  const box = (key: string, rows: [string, string, JSX.Element[]][]) => (
    <Box key={key} flexDirection="column" borderStyle="round" borderColor={pal().edge} paddingX={1}>
      {rows.map(([rowKey, caption, body]) => (
        <Box key={rowKey} columnGap={2} flexWrap="wrap">
          <Text dimColor>{caption}</Text>
          {body}
        </Box>
      ))}
    </Box>
  )

  const layout = layoutOf(settings)
  const isOnNow = (id: PaneId) => (id === 'plan' ? settings.plan : layout.some(row => row.some(slot => slot.id === id && slot.on)))

  // A widget's runs as one Text: off is struck through and plain, a sample dim, a real figure as the band draws it.
  const drawn = (key: string, segments: Segment[], isOn: boolean, isSample: boolean) => (
    <Text key={key} wrap="truncate-end" dimColor={!isOn || isSample} strikethrough={!isOn}>
      {segments.map((seg, i) => (
        <Text
          key={`s-${i}`}
          color={isOn ? seg.color : undefined}
          backgroundColor={seg.backgroundColor}
          bold={isOn && seg.bold}
          dimColor={seg.dim}
        >
          {seg.text}
        </Text>
      ))}
    </Text>
  )

  // A chip is as wide as its title with the marker or its figures, whichever is longer, plus its padding:
  // the title sits right over the figures, and the chips of a line make a grid.
  const widthOf = (title: string, segments: Segment[]) =>
    Math.max(cells(`▸ ${title.toUpperCase()}`), cells(segments.map(seg => seg.text).join(''))) + 2

  // A chip draws the widget as the band does now, or a sample of it while it has nothing to show.
  const chip = async (id: PaneId) => {
    const isOn = isOnNow(id)
    const isPicked = picked === id
    // The plan bar is drawn from its sample: it exists only while the chat runs a plan.
    const live = id === 'plan' ? null : await widget(id)
    const isSample = live === null
    const segments = isSample ? sampleOf(id, e.surface) : segmentsOf(live)
    const title = nameOf(id)
    if (Client) {
      return <Client key={`w-${id}`} module="./settings-chip.tsx" props={{ title, isOn, isPicked, isSample, segments, width: widthOf(title, segments), pickedBg: pal().picked }} />
    }
    const pick = () => void update($, pickedAtom, p => (p === id ? null : id))
    return (
      <Button key={`w-${id}`} plain label={title} onPress={pick}>
        <Box flexDirection="column" paddingX={1} backgroundColor={isPicked ? pal().picked : undefined}>
          <Text wrap="truncate-end" dimColor>
            {isPicked ? '▸ ' : ''}
            {title.toUpperCase()}
          </Text>
          {drawn(`d-${id}`, segments, isOn, isSample)}
        </Box>
      </Button>
    )
  }

  // One box for every line, the lines split by a full-width rule. Every chip sits under the one parent, so
  // a chip moved to another line keeps its region, and with it the keys.
  const rule = (key: string) => (
    <Box key={key} width="100%" height={1} overflow="hidden">
      <Text color={pal().rule} wrap="clip">
        {'─'.repeat(300)}
      </Text>
    </Box>
  )
  const board = async () => {
    const parts: JSX.Element[] = []
    for (const [l, row] of layout.entries()) {
      if (l > 0) parts.push(rule(`rule-${l}`))
      for (const slot of row) parts.push(await chip(slot.id))
    }
    return (
      <Box key="board" flexDirection="row" flexWrap="wrap" columnGap={0} borderStyle="round" borderColor={pal().edge}>
        {parts}
      </Box>
    )
  }

  // A key as a small cap, then what it does.
  const cap = (key: string, keys: string, what: string) => (
    <Box key={key} gap={1}>
      <Text backgroundColor={pal().keycap} color={pal().keycapText} bold>{` ${keys} `}</Text>
      <Text dimColor>{what}</Text>
    </Box>
  )
  const legendOf = (keys: [string, string][]) => (
    <Box key="legend" columnGap={2} flexWrap="wrap">
      {keys.map(([k, what]) => cap(`k-${k}`, k, what))}
    </Box>
  )
  // The terminal draws Save and Cancel as caps on the last line; the desktop keeps them in its legend and buttons.
  const SAVE_CANCEL: [string, string][] = []
  const legend = legendOf([['← →', 'Move'], ['↑ ↓', 'Line'], ['Space', 'On/off'], ...SAVE_CANCEL])
  // What the picked chip is, and does: one dim line that wraps; nothing while none is picked.
  const describe = (name: string | null, help: string) =>
    name === null ? null : (
      <Text key="what" dimColor>
        <Text color={accent()} bold>{`${name}: `}</Text>
        {help}
      </Text>
    )
  // The blocks of a tab are split by a blank line on the terminal.
  const section = (key: string, children: (JSX.Element | null)[]) => (
    <Box key={key} flexDirection="column">
      {children}
    </Box>
  )

  // Without regions the chips are plain buttons and take no keys: these move the picked one.
  const moves = (id: PaneId) => {
    const step = (way: Way | 'toggle') => () => (id === 'plan' ? void editDraft($, s => ({ ...s, plan: !s.plan })) : void moveBy($, id, way))
    if (id === 'plan') {
      return (
        <Box key="moves" gap={1} flexWrap="wrap">
          <Button key="mv-toggle" label="On/off" onPress={step('toggle')} />
        </Box>
      )
    }
    return (
      <Box key="moves" gap={1} flexWrap="wrap">
        <Button key="mv-left" label="←" onPress={step('left')} />
        <Button key="mv-right" label="→" onPress={step('right')} />
        <Button key="mv-up" label="↑" onPress={step('up')} />
        <Button key="mv-down" label="↓" onPress={step('down')} />
        <Button key="mv-toggle" label="On/off" onPress={step('toggle')} />
      </Box>
    )
  }

  const pickedId = WIDGETS.some(([id]) => id === picked) ? (picked as PaneId) : null

  // The band as it will look once saved, in the band's own box: the lines that are on, a widget with nothing
  // to show yet drawn as a dim sample.
  const preview = async () => {
    const lines = []
    if (settings.plan) {
      const plan = await planLine({ done: 3, total: 5, step: 'Reading code', at: await $.clock.now() })
      if (plan !== null) lines.push(<Box key="pv-plan">{plan}</Box>)
    }
    for (const [i, row] of bandLines(settings).entries()) {
      const shown = []
      for (const id of row) shown.push((await widget(id)) ?? drawn(`pv-${id}`, sampleOf(id, e.surface), true, true))
      lines.push(
        <Box key={`pv-${i}`} flexWrap="wrap">
          {shown.flatMap((w, j) => (j === 0 ? [w] : [<Text key={`dot-${j}`} dimColor>{sepOf(e.surface)}</Text>, w]))}
        </Box>,
      )
    }
    return (
      <Box key="preview" flexDirection="column">
        <Text bold>Preview:</Text>
        <Box flexDirection="column" paddingX={1} {...frame(e.surface)}>
          {lines.length === 0 ? <Text dimColor>Nothing to show yet</Text> : lines}
        </Box>
      </Box>
    )
  }

  const bandTab = async () => [
    <Box key="config" flexDirection="column">
      {box('options', [
        [
          'preset',
          'PRESET',
          PRESET_CHIPS.map(([id, label]) =>
            choice(
              `preset-${id}`,
              label,
              settings.preset === id,
              // Custom brings back the layout last saved as custom; moving or switching a widget makes a new one.
              edit(s => ({ ...s, preset: id })),
            ),
          ),
        ],
        // The two surface-only rows: the theme is the desktop app's, the position the terminal's.
        ...(isDesktop ? [
        [
          'appearance',
          'THEME',
          [
            choice('appearance-auto', 'Match Claude Code', settings.appearance === 'auto', edit(s => ({ ...s, appearance: 'auto' }))),
            choice('appearance-dark', 'Dark', settings.appearance === 'dark', edit(s => ({ ...s, appearance: 'dark' }))),
            choice('appearance-light', 'Light', settings.appearance === 'light', edit(s => ({ ...s, appearance: 'light' }))),
          ],
        ],
        ] as [string, string, JSX.Element[]][] : []),
        ...(isDesktop ? [] : [
        [
          'position',
          'POSITION',
          [
            choice('position-below', 'Under the prompt', settings.position === 'below', edit(s => ({ ...s, position: 'below' }))),
            choice('position-above', 'Above', settings.position === 'above', edit(s => ({ ...s, position: 'above' }))),
          ],
        ],
        ] as [string, string, JSX.Element[]][]),
      ])}
      <Box key="plan-frame" borderStyle="round" borderColor={pal().edge}>
        {await chip('plan')}
      </Box>
      {await board()}
    </Box>,
    section('keys', [
      Client ? (pickedId === 'plan' ? legendOf([['Space', 'On/off']]) : legend) : pickedId === null ? null : moves(pickedId),
      describe(pickedId === null ? null : nameOf(pickedId), pickedId === null ? '' : helpOf(pickedId)),
    ]),
    section('preview-section', [await preview()]),
  ]

  // What a field looks like on a card, as runs of text for a chip.
  const fieldSegments = (f: keyof Settings['rowFields']): Segment[] => {
    switch (f) {
      case 'model': {
        const m = modelLabel('claude-opus-5-5')
        return [{ text: m.name, ...(m.color ? { color: m.color } : {}) }]
      }
      case 'effort': {
        const eff = effortLabel('high', true)
        return [{ text: eff.text, ...(eff.color ? { color: eff.color } : {}), bold: eff.bold }]
      }
      case 'progress':
        return barRuns(e.surface, [true, true, true, false, false, false, false, false], barColor('running')).map(run => ({
          text: run.text,
          ...(run.color ? { color: run.color } : {}),
          ...(run.backgroundColor ? { backgroundColor: run.backgroundColor } : {}),
        }))
      case 'tokens':
        return [{ text: k(12_345) }]
      case 'cost':
        return [{ text: usd(0.42) }]
      case 'elapsed':
        return [{ text: mmss(83_000) }]
    }
  }

  const pickedField = fieldOf(await read($, pickedFieldAtom)) ?? null
  const fieldChips = () =>
    ROW_FIELDS.map(([f, title]) => {
      const segments = fieldSegments(f)
      const toggle = edit(s => ({ ...s, rowFields: { ...s.rowFields, [f]: !s.rowFields[f] } }))
      // A Client cannot draw an Svg, so the desktop's progress chip is a button of the pane's own.
      if (f === 'progress' && isDesktop && Svg) {
        const isPicked = pickedField === f
        return (
          <Button key={`f-${f}`} plain label={title} onPress={() => void update($, pickedFieldAtom, () => f)}>
            <Box flexDirection="column" paddingX={1} width={widthOf(title, segments)} backgroundColor={isPicked ? pal().picked : undefined}>
              <Text dimColor>{`${isPicked ? '▸ ' : ''}${title.toUpperCase()}`}</Text>
              <Box>
                <Svg source={barSvg([true, true, true, false, false, false, false, false], barColor('running'))} alt="progress" />
              </Box>
            </Box>
          </Button>
        )
      }
      return Client ? (
        <Client
          key={`f-${f}`}
          module="./settings-chip.tsx"
          props={{
            title,
            isOn: settings.rowFields[f],
            isPicked: pickedField === f,
            isSample: false,
            segments,
            width: widthOf(title, segments),
            pickedBg: pal().picked,
          }}
        />
      ) : (
        // Without regions a button is the choice itself.
        choice(`field-${f}`, title, settings.rowFields[f], toggle, true)
      )
    })

  const rowsTab = async () => [
    box('scope', [
      [
        'scope',
        'PROGRESS BAR',
        [
          choice('scope-all', 'All agents', settings.progressScope === 'all', edit(s => ({ ...s, progressScope: 'all' }))),
          choice('scope-notQuick', 'All but quick', settings.progressScope === 'notQuick', edit(s => ({ ...s, progressScope: 'notQuick' }))),
        ],
      ],
    ]),
    <Box key="config" flexDirection="column">
      <Box key="board" flexDirection="row" flexWrap="wrap" columnGap={0} borderStyle="round" borderColor={pal().edge}>
        {fieldChips()}
      </Box>
    </Box>,
    section('keys', [
      Client ? legendOf([['← →', 'Select'], ['Space', 'On/off'], ...SAVE_CANCEL]) : null,
      describe(
        pickedField === null ? null : (ROW_FIELDS.find(([f]) => f === pickedField)?.[1] ?? null),
        ROW_FIELDS.find(([f]) => f === pickedField)?.[2] ?? '',
      ),
    ]),
    section('preview-section', [
      <Box key="preview" flexDirection="column">
        <Text bold>Preview:</Text>
        {sampleAgentCard($, e, e.props.bodyColumns, settings.rowFields, await $.clock.now())}
      </Box>,
    ]),
  ]

  const behaviorTab = () => [
    box('notify', [
      ['notify', 'NOTIFY', [
      ...ALERTS.map(([a, label]) =>
        choice(`alert-${a}`, label, settings.alerts[a], edit(s => ({ ...s, alerts: { ...s.alerts, [a]: !s.alerts[a] } })), true),
      ),
      choice('ding', '🔔 Ding', settings.ding, edit(s => ({ ...s, ding: !s.ding })), true),
    ]],
    ]),
  ]

  // Edits stay in the draft until Save writes them; Cancel throws them away.
  // The pointer lights the word, not the cap; a click keeps nothing.
  const LIT = { backgroundColor: pal().accent, color: pal().onAccent, dimColor: false }
  const keyCap = (key: string, keys: string, what: string, onPress: () => void) => (
    <Button key={key} label={what} plain hotkey={keys.toLowerCase()} onPress={onPress}>
      <Box key={`${key}-box`} gap={1}>
        <Text backgroundColor={pal().keycap} color={pal().keycapText} bold>{` ${keys} `}</Text>
        <Text dimColor hover={LIT}>{what}</Text>
      </Box>
    </Button>
  )
  const actions = (
    <Box key="actions" columnGap={2} flexWrap="wrap">
      {keyCap('save', 'S', 'Save', () => void saveDraft($))}
      {keyCap('cancel', 'C', 'Cancel', () => void discardDraft($))}
      {isDirty ? <Text color={pal().levelWarn}>● Unsaved changes</Text> : null}
    </Box>
  )

  // The terminal's tabs are a bar: the open one inverse in the accent, the others plain, a rule under.
  const tabs = (
    <Box key="tabs" flexDirection="column">
      <Box>
        {TABS.map(([id, label]) => (
          <Button key={`tab-${id}`} plain label={label} onPress={() => void update($, tabAtom, () => id)}>
            {tab === id ? (
              <Text backgroundColor={pal().accent} color={pal().onAccent} bold>{` ${label} `}</Text>
            ) : (
              <Text dimColor>{` ${label} `}</Text>
            )}
          </Button>
        ))}
      </Box>
      {rule('tabs-rule')}
    </Box>
  )

  return (
    <Box flexDirection="column">
      {tabs}
      {tab === 'rows' ? await rowsTab() : tab === 'behavior' ? behaviorTab() : await bandTab()}
      {actions}
    </Box>
  )
}
