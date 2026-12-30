import { describe, expect, it } from 'vitest'
import { automaticUpdateSettingsForMode, resolveAutomaticUpdateMode } from './automatic-update-mode'

describe('resolveAutomaticUpdateMode', () => {
  it.each([
    ['settings that never loaded', undefined],
    ['a new profile', {}],
    ['an unreadable choice', { automaticUpdateMode: 'sometimes' }]
  ])('installs in the background for %s only where the app can', (_name, settings) => {
    expect(resolveAutomaticUpdateMode(settings, true)).toBe('auto')
    expect(resolveAutomaticUpdateMode(settings, false)).toBe('notify')
  })

  it.each([
    ['off', { automaticUpdateMode: 'off', automaticUpdates: false }, 'off'],
    ['off, saved alone', { automaticUpdateMode: 'off' }, 'off'],
    ['notify', { automaticUpdateMode: 'notify', automaticUpdates: false }, 'notify'],
    ['auto', { automaticUpdateMode: 'auto', automaticUpdates: true }, 'auto'],
    [
      'off over an older switch left on',
      { automaticUpdateMode: 'off', automaticUpdates: true },
      'off'
    ],
    [
      'notify over an older switch left on',
      { automaticUpdateMode: 'notify', automaticUpdates: true },
      'notify'
    ],
    [
      'an older switch turned off after auto',
      { automaticUpdateMode: 'auto', automaticUpdates: false },
      'notify'
    ],
    ['the older switch turned off', { automaticUpdates: false }, 'notify'],
    ['the older switch turned on', { automaticUpdates: true }, 'auto']
  ] as const)('keeps %s', (_name, settings, mode) => {
    expect(resolveAutomaticUpdateMode(settings, true)).toBe(mode)
    expect(resolveAutomaticUpdateMode(settings, false)).toBe(mode)
  })

  it.each(['off', 'notify', 'auto'] as const)('reads back %s as saved from Settings', (mode) => {
    expect(resolveAutomaticUpdateMode(automaticUpdateSettingsForMode(mode), true)).toBe(mode)
  })
})
