import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/knotport-profiles/constants'
import { normalizeLoadedGlobalSettings } from './normalize-loaded-global-settings'
import { prepareLoadedProfileSettings } from './prepare-loaded-profile-settings'
import { prepareLoadedTerminalSettings } from './prepare-loaded-terminal-settings'

it.each([
  [undefined, true],
  [false, false],
  [true, true]
])('loads Voice when the saved preference is %s', (saved, expected) => {
  const parsed = getDefaultPersistedState('/fixture-home')
  if (saved === undefined) {
    delete parsed.settings.voice
  } else {
    parsed.settings.voice!.enabled = saved
  }
  const terminal = prepareLoadedTerminalSettings(parsed, () => {})
  const profile = prepareLoadedProfileSettings(parsed, terminal.defaults, () => {})
  expect(normalizeLoadedGlobalSettings(parsed, terminal, profile).voice?.enabled).toBe(expected)
})
