import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../shared/knotport-profiles/constants'
import type { Store } from '../persistence/loading-store/store'
import {
  _setStoreForTests,
  initTelemetry,
  isTelemetryEnabled,
  persistBannerAcknowledgeWithoutEmitting,
  setOptIn,
  shutdownTelemetry,
  track
} from './client'
import { resolveConsent } from './consent'

const settings = (telemetry: GlobalSettings['telemetry']): GlobalSettings => ({
  ...getDefaultSettings('/home'),
  telemetry
})

afterEach(() => {
  _setStoreForTests(null)
  vi.unstubAllEnvs()
})

describe('zero-telemetry consent and client', () => {
  it('unconditionally resolves consent as disabled regardless of persisted settings', () => {
    const expected = { effective: 'disabled', reason: 'knotport_disabled' } as const
    expect(resolveConsent()).toEqual(expected)
    expect(resolveConsent(settings(undefined))).toEqual(expected)
    expect(
      resolveConsent(
        settings({ optedIn: true, installId: 'legacy-id', existedBeforeTelemetryRelease: false })
      )
    ).toEqual(expected)
    expect(
      resolveConsent(
        settings({ optedIn: null, installId: 'legacy-id', existedBeforeTelemetryRelease: true })
      )
    ).toEqual(expected)
    expect(
      resolveConsent(
        settings({ optedIn: false, installId: '', existedBeforeTelemetryRelease: false })
      )
    ).toEqual(expected)
  })

  it('never enables telemetry, emits events, or mutates settings on opt-in calls', async () => {
    const updateSettings = vi.fn()
    const current = settings({
      optedIn: false,
      installId: '',
      existedBeforeTelemetryRelease: false
    })
    const store = {
      getSettings: () => current,
      updateSettings
    }
    const scheduleStart = vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: zero-telemetry client only reads settings from the store.
    initTelemetry(store as unknown as Store, scheduleStart)

    expect(scheduleStart).not.toHaveBeenCalled()
    expect(isTelemetryEnabled()).toBe(false)
    expect(track('app_opened', { nth_repo_added: 0 })).toBe(false)

    await setOptIn('settings', true)
    await persistBannerAcknowledgeWithoutEmitting()
    await shutdownTelemetry()

    expect(isTelemetryEnabled()).toBe(false)
    expect(updateSettings).not.toHaveBeenCalled()
  })
})
