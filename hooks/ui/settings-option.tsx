// One option of the settings pane (a preset, a position, a switch) as a region of its own: a plain Button
// would leave the keys with the prompt, so S and C typed after a click would land there.
// A click or Enter/Space presses it; S saves and C cancels. The hooks module owns the draft.

import type { ClientModule } from 'claude-code'

export type OptionProps = {
  label: string
  isOn: boolean
  // `[x]`/`[ ]` before the label.
  isCheck: boolean
  // The palette's accent, which this module cannot import.
  color: string
}

const SettingsOption: ClientModule<OptionProps> = (c, surface) => {
  const { Text } = surface.elements
  surface.onPointer(e => {
    if (e.type === 'down' && e.button === 'left') surface.post({ type: 'press' })
  })
  surface.onKey(e => {
    if (e.key === ' ' || e.key === 'space' || e.key === 'enter') surface.post({ type: 'press' })
    else if (e.key === 's') surface.post({ type: 'save' })
    else if (e.key === 'c') surface.post({ type: 'cancel' })
  })
  return (
    <Text color={c.isOn ? c.color : undefined} bold={c.isOn}>
      {c.isCheck ? `${c.isOn ? '[x]' : '[ ]'} ${c.label}` : c.label}
    </Text>
  )
}

export default SettingsOption
