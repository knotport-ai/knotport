import { registerRendererMemoryProfileContributor } from '../../../../diagnostics/memory/renderer-memory-profile'
import { countHiddenLiveBrowserGuests } from '../browser-guest-activity'
import { getFreedBrowserPageCount } from './browser-freed-pages'

/** Registers count-only browser guest memory telemetry without inflating webview-registry.ts. */
export function registerBrowserGuestMemoryProfile(getLiveGuestCount: () => number): void {
  registerRendererMemoryProfileContributor('browserGuests', () => ({
    liveGuests: getLiveGuestCount(),
    hiddenLiveGuests: countHiddenLiveBrowserGuests(),
    freedPages: getFreedBrowserPageCount()
  }))
}
