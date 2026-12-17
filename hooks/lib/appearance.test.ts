import { expect, test } from 'claude-code/testing'

import { resolveScheme } from './appearance'
import { normalizeSettings } from './settings'

test('light pins light and dark pins dark, whatever the theme', () => {
  expect(resolveScheme('light', 'dark')).toBe('light')
  expect(resolveScheme('light', undefined)).toBe('light')
  expect(resolveScheme('dark', 'light')).toBe('dark')
})

test('auto follows a theme whose name starts with light, and is dark for anything else', () => {
  for (const name of ['light', 'light-ansi', 'light-daltonized']) expect(resolveScheme('auto', name)).toBe('light')
  for (const name of ['dark', 'dark-ansi', 'dark-daltonized', 'auto', 'orange', '', undefined, null, 3]) {
    expect(resolveScheme('auto', name)).toBe('dark')
  }
})

test('the stored appearance falls back to auto', () => {
  expect(normalizeSettings({}).appearance).toBe('auto')
  expect(normalizeSettings({ appearance: 'light' }).appearance).toBe('light')
  expect(normalizeSettings({ appearance: 'sepia' }).appearance).toBe('auto')
  expect(normalizeSettings(null).appearance).toBe('auto')
})
