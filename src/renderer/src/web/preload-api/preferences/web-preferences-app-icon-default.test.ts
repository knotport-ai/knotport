// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { SETTINGS_STORAGE_KEY } from '../web-storage'
import { mergeSettings } from './web-preference-normalization'
import { getStoredSettings, writeStoredSettings } from './web-preferences-store'

const saveSettings = (settings: Record<string, unknown>): void =>
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))

describe('web app icon default', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('starts a new browser, and a saved one without an icon, in Quiet', () => {
    expect(getStoredSettings()).toMatchObject({ appIcon: 'quiet', theme: 'system' })

    saveSettings({ theme: 'dark' })
    expect(getStoredSettings()).toMatchObject({ appIcon: 'quiet', theme: 'dark' })
  })

  it.each(['orange', 'caramel', 'coral', 'glacier', 'milk'] as const)(
    'keeps a saved %s through unrelated writes',
    (appIcon) => {
      saveSettings({ theme: 'dark', appIcon })
      writeStoredSettings(mergeSettings(getStoredSettings(), { theme: 'light' }))
      expect(getStoredSettings()).toMatchObject({ appIcon, theme: 'light' })
    }
  )

  it.each([undefined, null, 'default'])('resets a saved icon to Quiet with %s', (reset) => {
    saveSettings({ theme: 'dark', appIcon: 'coral' })
    // @ts-expect-error A reset arrives as an empty or unknown id, which the type rules out.
    const next = mergeSettings(getStoredSettings(), { appIcon: reset })
    expect(next).toMatchObject({ appIcon: 'quiet', theme: 'dark' })
  })
})
