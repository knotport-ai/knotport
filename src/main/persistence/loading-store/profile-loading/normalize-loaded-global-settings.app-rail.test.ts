import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/knotport-profiles/constants'
import { normalizeLoadedGlobalSettings } from './normalize-loaded-global-settings'
import { prepareLoadedProfileSettings } from './prepare-loaded-profile-settings'
import { prepareLoadedTerminalSettings } from './prepare-loaded-terminal-settings'

it.each([
  [undefined, false],
  [false, false],
  [true, true]
])('loads the app rail when the saved auto-hide value is %s', (storedAutoHide, autoHide) => {
  const parsed = getDefaultPersistedState('/fixture-home')
  if (storedAutoHide === undefined) {
    delete parsed.settings.appRailAutoHide
  } else {
    parsed.settings.appRailAutoHide = storedAutoHide
  }
  const terminal = prepareLoadedTerminalSettings(parsed, () => {})
  const profile = prepareLoadedProfileSettings(parsed, terminal.defaults, () => {})
  const settings = normalizeLoadedGlobalSettings(parsed, terminal, profile)

  expect(settings.appRailAutoHide).toBe(autoHide)
})
