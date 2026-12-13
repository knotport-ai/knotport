import { defineMethod, InvalidArgumentError } from '../../core'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { PersistedUIState } from '../../../../../shared/knotport-profiles/persisted-ui-state-types'
import { LocalDesktopPreferencesUpdate } from '../../../../../shared/rpc-contract/client-ui/local-desktop-preferences-params'
import { sanitizeDesktopSettingsUpdate } from '../../../../ipc/settings/desktop-settings-update-sanitization'
import { sanitizeOnboardingUpdate } from '../../../../persistence/applying-settings/onboarding-normalization'

// Only knotportd launched by the Tauri shell serves its window the whole profile, as Electron main serves its renderer.
function assertLocalDesktopShell(): void {
  if (process.env.KNOTPORT_TAURI_LOCAL_DESKTOP !== '1') {
    throw new InvalidArgumentError('Preferences are served only to the local desktop window.')
  }
}

export const LOCAL_DESKTOP_PREFERENCES_GET = defineMethod({
  name: 'localDesktop.preferences.get',
  permission: 'desktop-control',
  share: 'not-shared',
  params: null,
  handler: (_params, { runtime }) => {
    assertLocalDesktopShell()
    const store = runtime.requireStore()
    return {
      settings: store.getSettings(),
      ui: store.getUI?.() ?? null,
      onboarding: store.getOnboarding?.() ?? null
    }
  }
})

export const LOCAL_DESKTOP_PREFERENCES_UPDATE = defineMethod({
  name: 'localDesktop.preferences.update',
  permission: 'desktop-control',
  share: 'not-shared',
  params: LocalDesktopPreferencesUpdate,
  handler: async (params, { runtime }) => {
    assertLocalDesktopShell()
    const store = runtime.requireStore()
    if (params.settings && Object.keys(params.settings).length > 0) {
      // Same sanitizing Electron's settings:set applies before writing this profile.
      const settings = await sanitizeDesktopSettingsUpdate(
        store,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the same untyped renderer payload Electron's settings:set accepts.
        params.settings as Partial<GlobalSettings>
      )
      if (Object.keys(settings).length > 0) {
        const before = store.getSettings()
        store.updateSettings?.(settings, { notifyListeners: true })
        if ('aiVaultSearch' in settings) {
          const { applySessionSearchSettingsChange } =
            await import('../../../../ai-vault-search/session-search-enablement')
          applySessionSearchSettingsChange(before, store.getSettings())
        }
      }
    }
    if (params.ui && Object.keys(params.ui).length > 0) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron's ui:set stores the renderer's patch as-is; this is the same writer.
      store.updateUI?.(params.ui as Partial<PersistedUIState>)
    }
    if (params.onboarding) {
      const onboarding = sanitizeOnboardingUpdate(params.onboarding)
      if (Object.keys(onboarding).length > 0) {
        store.updateOnboarding?.(onboarding)
      }
    }
    return { ok: true as const }
  }
})

export const LOCAL_DESKTOP_PREFERENCE_METHODS = [
  LOCAL_DESKTOP_PREFERENCES_GET,
  LOCAL_DESKTOP_PREFERENCES_UPDATE
]
