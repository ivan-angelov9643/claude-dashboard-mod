// One chip of the settings pane as a region of its own: a click picks it and gives it the keys, so the
// arrows move it and space switches it on or off. A picked chip is on a grey ground with a marker. A plain Button would keep the keys for itself.
// Every change goes to the hooks module as a message (`ui.message`), which owns the draft.

import type { ClientModule } from 'claude-code'

import type { Segment } from './chip-segments'

export type ChipProps = {
  // The small caption above the figures.
  title: string
  isOn: boolean
  isPicked: boolean
  // A widget with nothing to show now is drawn as a sample, dim.
  isSample: boolean
  segments: Segment[]
  // Cells, so the title is right over the figures and the chips line up.
  width: number
  // The ground of a picked chip, from the palette: this module runs on the surface and cannot import it.
  pickedBg: string
}

const STEPS: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  up: 'up', down: 'down', left: 'left', right: 'right',
}

const SettingsChip: ClientModule<ChipProps> = (c, surface) => {
  const { Box, Text } = surface.elements
  surface.onPointer(e => {
    if (e.type === 'down' && e.button === 'left') surface.post({ type: 'select' })
  })
  surface.onKey(e => {
    const way = STEPS[e.key]
    if (way) surface.post({ type: 'step', way })
    else if (e.key === ' ' || e.key === 'space') surface.post({ type: 'toggle' })
    else if (e.key === 's') surface.post({ type: 'save' })
    else if (e.key === 'c') surface.post({ type: 'cancel' })
  })

  // Off is struck through and plain; a sample is dim; a real figure keeps the band's colours.
  return (
    <Box width={c.width} flexShrink={0} paddingX={1} flexDirection="column" backgroundColor={c.isPicked ? c.pickedBg : undefined}>
      <Text wrap="truncate-end" dimColor>
        {c.isPicked ? '▸ ' : ''}
        {c.title.toUpperCase()}
      </Text>
      <Text wrap="truncate-end" dimColor={!c.isOn || c.isSample} strikethrough={!c.isOn}>
        {c.segments.map(s => (
          <Text
            color={c.isOn ? s.color : undefined}
            backgroundColor={s.backgroundColor}
            bold={c.isOn && s.bold}
            dimColor={s.dim}
          >
            {s.text}
          </Text>
        ))}
      </Text>
    </Box>
  )
}

export default SettingsChip
