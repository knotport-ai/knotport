import { describe, expect, it } from 'vitest'
import { APP_ICON_OPTIONS } from '../../../../shared/app-lifecycle/identity/app-icon'
import { fixture, withReopenedProfileStore } from './profile-state-delayed-authority-fixture'

describe('app icon profile settings', () => {
  it('saves each color independently of the appearance mode and reloads it', async () => {
    const { store, readState } = await fixture()
    for (const { id } of APP_ICON_OPTIONS) {
      store.updateSettings({ appIcon: id })
      for (const theme of ['dark', 'light', 'system'] as const) {
        store.updateSettings({ theme })
        expect(store.getSettings().appIcon).toBe(id)
      }
      await store.flushPendingOrThrowAsync()
      const saved = readState()
      expect(saved.settings.appIcon).toBe(id)
      await withReopenedProfileStore(saved, 'reopen.json', (reopened) => {
        expect(reopened.getSettings()).toMatchObject({ appIcon: id, theme: 'system' })
      })
    }
  })

  it.each([
    ['classic', 'orange'],
    ['watercolor', 'orange'],
    ['blue', 'glacier'],
    ['custom', 'orange'],
    ['../missing.png', 'orange']
  ])('loads the legacy setting %s as %s', async (old, expected) => {
    const { store } = await fixture(undefined, { appIcon: old, theme: 'dark' })
    expect(store.getSettings()).toMatchObject({ appIcon: expected, theme: 'dark' })
  })
})
