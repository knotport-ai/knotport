import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeSettingsProjection } from '../core-desktop/native-settings-projection'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'

const electronState = vi.hoisted(() => ({
  nativeTheme: {
    themeSource: 'system' as 'system' | 'light' | 'dark'
  }
}))

const syncAppIconWithThemeMock = vi.hoisted(() => vi.fn())
const writeHttp1CompatibilityMarkerMock = vi.hoisted(() => vi.fn())
const syncMacMenuBarIconMock = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  nativeTheme: electronState.nativeTheme
}))

vi.mock('../window/desktop-integration/app-icon', () => ({
  syncAppIconWithTheme: syncAppIconWithThemeMock
}))

vi.mock('./network-compatibility/http1-compatibility-marker', () => ({
  writeHttp1CompatibilityMarker: writeHttp1CompatibilityMarkerMock
}))

vi.mock('./main-window/main-window-actions', () => ({
  syncMacMenuBarIcon: syncMacMenuBarIconMock
}))

import { followNativeSettingChanges } from './native-setting-subscriptions'

describe('nativeTheme.themeSource startup and runtime sync', () => {
  beforeEach(() => {
    electronState.nativeTheme.themeSource = 'system'
    syncAppIconWithThemeMock.mockReset()
    writeHttp1CompatibilityMarkerMock.mockReset()
    syncMacMenuBarIconMock.mockReset()
  })

  it('syncs nativeTheme.themeSource immediately from persisted settings and on theme updates', () => {
    let settings = { theme: 'light', appIcon: 'default' } as unknown as GlobalSettings
    let listener: ((updates: Partial<GlobalSettings>, current: GlobalSettings) => void) | undefined
    const nativeSettings = {
      getSettings: () => settings,
      onSettingsChanged: (
        cb: (updates: Partial<GlobalSettings>, current: GlobalSettings) => void
      ) => {
        listener = cb
        return () => {}
      }
    } as unknown as NativeSettingsProjection

    followNativeSettingChanges(nativeSettings, {
      canonicalUserDataPath: '/tmp/knotport-test',
      profileId: 'default',
      hangWatchdog: null
    })

    expect(electronState.nativeTheme.themeSource).toBe('light')

    settings = { ...settings, theme: 'dark' }
    listener?.({ theme: 'dark' }, settings)
    expect(electronState.nativeTheme.themeSource).toBe('dark')
    expect(syncAppIconWithThemeMock).toHaveBeenCalledWith('default')

    settings = { ...settings, theme: 'system' }
    listener?.({ theme: 'system' }, settings)
    expect(electronState.nativeTheme.themeSource).toBe('system')
  })
})
