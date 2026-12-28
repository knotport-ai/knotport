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

  // Earlier releases saved `orange` for everyone, chosen or not, so it always counts as a choice.
  it.each(APP_ICON_OPTIONS.map(({ id }) => id))(
    'keeps a saved %s across an upgrade',
    async (id) => {
      const { store, readState } = await fixture(undefined, { appIcon: id, theme: 'light' })
      expect(store.getSettings()).toMatchObject({ appIcon: id, theme: 'light' })
      store.updateSettings({ theme: 'dark' })
      await store.flushPendingOrThrowAsync()
      expect(readState().settings).toMatchObject({ appIcon: id, theme: 'dark' })
    }
  )

  it.each([undefined, null, 'default'])('resets a saved icon to Quiet with %s', async (reset) => {
    const { store, readState } = await fixture(undefined, { appIcon: 'coral', theme: 'dark' })
    // @ts-expect-error A reset arrives as an empty or unknown id, which the type rules out.
    store.updateSettings({ appIcon: reset })
    await store.flushPendingOrThrowAsync()
    expect(store.getSettings()).toMatchObject({ appIcon: 'quiet', theme: 'dark' })
    expect(readState().settings.appIcon).toBe('quiet')
  })

  it.each([
    ['classic', 'quiet'],
    ['watercolor', 'quiet'],
    ['blue', 'glacier'],
    ['custom', 'quiet'],
    ['../missing.png', 'quiet']
  ])('loads the legacy setting %s as %s', async (old, expected) => {
    const { store } = await fixture(undefined, { appIcon: old, theme: 'dark' })
    expect(store.getSettings()).toMatchObject({ appIcon: expected, theme: 'dark' })
  })
})
