import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/knotport-profiles/constants'
import { normalizeLoadedGlobalSettings } from './normalize-loaded-global-settings'
import { prepareLoadedProfileSettings } from './prepare-loaded-profile-settings'
import { prepareLoadedTerminalSettings } from './prepare-loaded-terminal-settings'

it.each([undefined, false, true])(
  'ignores obsolete rail preferences on load (%s)',
  (storedAutoHide) => {
    const parsed = getDefaultPersistedState('/fixture-home')
    Object.assign(parsed.settings, {
      experimentalAppRail: false,
      appRailAutoHide: storedAutoHide,
      appRailEnabled: false,
      autoHideAppRail: true
    })
    const terminal = prepareLoadedTerminalSettings(parsed, () => {})
    const profile = prepareLoadedProfileSettings(parsed, terminal.defaults, () => {})
    const settings = normalizeLoadedGlobalSettings(parsed, terminal, profile)

    expect(settings.appRailAutoHide).toBe(false)
    expect(settings.experimentalAppRail).toBe(true)
  }
)
