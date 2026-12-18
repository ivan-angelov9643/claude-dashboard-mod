import { pal } from '../lib/palette'
import { effortLabel, k, levelColor, modelLabel, usd } from '../lib/format'
import type { WidgetId } from '../lib/settings'
import { barRuns, tally } from './look'

// One run of a chip's text: plain data, so it can travel to the chip's surface module as props.
export type Segment = { text: string; color?: string; backgroundColor?: string; bold?: boolean; dim?: boolean }

type Style = Omit<Segment, 'text'>

// What a chip of the pane stands for: a widget of the band, or the plan bar, which has a frame and a switch but no place.
export type PaneId = WidgetId | 'plan'

// The runs of a widget's drawing: its text, and the colour, bold and dim of each Text around it.
export function segmentsOf(node: unknown, inherit: Style = {}): Segment[] {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number') return [{ text: String(node), ...inherit }]
  if (Array.isArray(node)) return node.flatMap(n => segmentsOf(n, inherit))
  // The engine's element keeps its children beside its props; a raw one inside them.
  const el = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown }
  const p = el.props ?? {}
  const style: Style =
    el.type === 'Text'
      ? {
          ...inherit,
          ...(typeof p.color === 'string' ? { color: p.color } : {}),
          ...(typeof p.backgroundColor === 'string' ? { backgroundColor: p.backgroundColor } : {}),
          ...(p.bold === true ? { bold: true } : {}),
          ...(p.dimColor === true ? { dim: true } : {}),
        }
      : inherit
  return segmentsOf(el.children ?? p.children, style)
}

const dot: Segment = { text: ' · ', dim: true }

// What a widget with nothing to show right now would look like: a plausible figure in its own
// colours, so the pane can show the user what switching it on does.
export function sampleOf(id: PaneId, surface: string): Segment[] {
  switch (id) {
    case 'cacheTimer':
      return [{ text: '🧊 cold', color: pal().cold }]
    case 'cachePrice':
      return [{ text: '$0.52 → ', dim: true }, { text: '$0.05', color: pal().saved, bold: true }]
    case 'ctx': {
      const cellCount = surface === 'terminal' ? 6 : 10
      const share = 0.4
      const bar = barRuns(
        surface,
        Array.from({ length: cellCount }, (_, i) => i < Math.round(share * cellCount)),
        levelColor(share),
      )
      return [
        { text: '🧠 ' },
        { text: `${k(400_000)}/${k(1_000_000)}`, color: levelColor(share) },
        { text: ' ' },
        ...bar.map(run => ({
          text: run.text,
          ...(run.color ? { color: run.color } : {}),
          ...(run.backgroundColor ? { backgroundColor: run.backgroundColor } : {}),
        })),
      ]
    }
    case 'model': {
      const m = modelLabel('claude-opus-5-5')
      const eff = effortLabel('high', false)
      return [
        { text: '✨ ' },
        { text: m.name, ...(m.color ? { color: m.color } : {}) },
        { text: ` ${eff.text}`, ...(eff.color ? { color: eff.color } : {}), bold: eff.bold },
      ]
    }
    case 'agents':
      return [
        { text: '🤖' },
        ...tally({ running: 0, waiting: 0, stuck: 0, done: 0, failed: 0, stopped: 0, idle: 0 }, true).map(p => ({
          text: ` ${p.text}`,
          color: p.color,
          bold: p.bold,
        })),
      ]
    case 'lastPrompt':
      return [
        { text: `🔁4 💬${k(1200)} 🔧${k(8000)} 💵${usd(0.12)}` },
      ]
    case 'project':
      return [{ text: '📁 my-project' }]
    case 'hint':
      return [{ text: 'session ', dim: true }, { text: usd(1.2) }, { text: ' · cache saved ', dim: true }, { text: usd(0.4), color: pal().saved }]
    case 'dayCost': {
      const cellCount = surface === 'terminal' ? 6 : 10
      const share = 18.4 / 25
      const bar = barRuns(
        surface,
        Array.from({ length: cellCount }, (_, i) => i < Math.round(share * cellCount)),
        levelColor(share),
      )
      return [
        { text: '💰 ' },
        { text: '$18.40/$25', color: levelColor(share) },
        { text: ' ' },
        ...bar.map(run => ({
          text: run.text,
          ...(run.color ? { color: run.color } : {}),
          ...(run.backgroundColor ? { backgroundColor: run.backgroundColor } : {}),
        })),
      ]
    }
    case 'plan': {
      const cellCount = surface === 'terminal' ? 6 : 10
      const bar = barRuns(
        surface,
        Array.from({ length: cellCount }, (_, i) => i < Math.round(0.6 * cellCount)),
        pal().saved,
      )
      // A chip draws no Svg: on the desktop the bar is left out, as the context's and the day cost's are.
      return [
        { text: '📋 ' },
        { text: '3/5', color: pal().saved },
        ...(surface === 'desktop' ? [] : [{ text: ' ' }, ...bar.map(run => ({
          text: run.text,
          ...(run.color ? { color: run.color } : {}),
          ...(run.backgroundColor ? { backgroundColor: run.backgroundColor } : {}),
        }))]),
        { text: '  Reading code' },
      ]
    }
    case 'weekly': {
      const cellCount = surface === 'terminal' ? 6 : 10
      const share = 0.42
      const bar = barRuns(
        surface,
        Array.from({ length: cellCount }, (_, i) => i < Math.round(share * cellCount)),
        levelColor(share),
      )
      return [
        { text: '📅 ' },
        { text: 'Fri 16:00 42%', color: levelColor(share) },
        { text: ' ' },
        ...bar.map(run => ({
          text: run.text,
          ...(run.color ? { color: run.color } : {}),
          ...(run.backgroundColor ? { backgroundColor: run.backgroundColor } : {}),
        })),
      ]
    }
  }
}
