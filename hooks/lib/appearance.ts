// Which colour set the mod draws with: the person's choice in /dash, or, on Auto, Claude Code's own theme.
import type { EngineInterface } from 'claude-code'

import { getScheme, setScheme } from './palette'
import type { Scheme } from './palette'

export type Appearance = 'auto' | 'dark' | 'light'

// Claude Code's `theme` row of /config holds names such as `dark`, `light`, `light-ansi`, `light-daltonized`.
// Anything else (`auto`, a name this does not know, no row) is drawn dark: the mod's original look.
export const resolveScheme = (appearance: Appearance, theme: unknown): Scheme =>
  appearance === 'light' || (appearance === 'auto' && typeof theme === 'string' && theme.startsWith('light')) ? 'light' : 'dark'

// The /config row is read at most this often while drawing; a draw is not a place to ask for it every time.
const CHECK_MS = 4000
let theme: unknown
let checkedAt = -Infinity
let isThemeLight = false

/**
 * Sets the palette for the draw that follows. Call it first in every render that uses colours, with the setting in
 * force there (the saved one, or the settings pane's draft). On Auto a change of Claude Code's theme redraws the app.
 */
export async function applyAppearance($: EngineInterface, appearance: Appearance): Promise<void> {
  // A colour is never worth a band that does not draw: any failure here leaves the set as it was.
  try {
    await refresh($, appearance)
  } catch {
    return
  }
  const next = resolveScheme(appearance, theme)
  if (next !== getScheme()) setScheme(next)
}

async function refresh($: EngineInterface, appearance: Appearance): Promise<void> {
  if (appearance === 'auto') {
    const now = await $.clock.now().catch(() => Date.now())
    if (now - checkedAt >= CHECK_MS || now < checkedAt) {
      checkedAt = now
      const rows = await $.config.list().catch(() => [])
      theme = rows.find(row => row.key === 'theme')?.value
      const light = resolveScheme('auto', theme) === 'light'
      if (light !== isThemeLight) {
        isThemeLight = light
        $.ui.invalidate('ui.render')
      }
    }
  }
}
