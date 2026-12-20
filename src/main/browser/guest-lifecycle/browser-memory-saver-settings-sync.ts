import {
  readBrowserMemorySaverPolicy,
  type BrowserMemorySaverGlobalSettings
} from '../../../shared/browser/guest-lifecycle/browser-memory-saver'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { applyBrowserMemorySaverE2EPolicy } from './browser-memory-saver-e2e-overrides'
import { getBrowserPageIdleDiscard } from './browser-page-idle-discard'

export type BrowserMemorySaverSettingsSource = {
  getSettings: () => BrowserMemorySaverGlobalSettings | undefined
  onSettingsChanged?: (listener: (updates: Partial<GlobalSettings>) => void) => () => void
}

let stopMemorySaverSync: (() => void) | undefined
/** Applies Settings > Browser > Memory Saver now and on every change, without a restart. */
export function syncBrowserMemorySaverPolicy(store: BrowserMemorySaverSettingsSource): void {
  stopMemorySaverSync?.()
  const apply = (): void =>
    getBrowserPageIdleDiscard().configure(
      applyBrowserMemorySaverE2EPolicy(readBrowserMemorySaverPolicy(store.getSettings()))
    )
  apply()
  stopMemorySaverSync = store.onSettingsChanged?.((updates) => {
    if (
      'browserGuestWorktreeRetentionBudget' in updates ||
      'browserMemorySaverHours' in updates ||
      'browserMemorySaverMaxHiddenLive' in updates
    ) {
      apply()
    }
  })
}
