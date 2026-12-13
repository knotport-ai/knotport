import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_DESKTOP_PREFERENCES_GET as get,
  LOCAL_DESKTOP_PREFERENCES_UPDATE as update
} from './local-desktop-preferences'
type Context = Parameters<typeof update.handler>[1]

function host() {
  const store = {
    getSettings: vi.fn(() => ({ theme: 'system', activeRuntimeEnvironmentId: null })),
    updateSettings: vi.fn(),
    getUI: vi.fn(() => ({ sidebarOpen: true })),
    updateUI: vi.fn(),
    getOnboarding: vi.fn(() => null),
    updateOnboarding: vi.fn()
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only runtime.requireStore().
  const context = { runtime: { requireStore: () => store } } as unknown as Context
  return { store, context }
}

afterEach(() => vi.unstubAllEnvs())

describe('localDesktop.preferences', () => {
  it('serves and writes the profile only from knotportd launched by the Tauri shell', async () => {
    vi.stubEnv('KNOTPORT_TAURI_LOCAL_DESKTOP', '')
    const { store, context } = host()
    expect(() => get.handler(undefined, context)).toThrow(
      'Preferences are served only to the local desktop window.'
    )
    await expect(update.handler({ settings: { theme: 'dark' } }, context)).rejects.toThrow(
      'Preferences are served only to the local desktop window.'
    )
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it("drops the main-owned keys Electron's settings:set refuses from a renderer", async () => {
    vi.stubEnv('KNOTPORT_TAURI_LOCAL_DESKTOP', '1')
    const { store, context } = host()
    await update.handler(
      {
        settings: {
          theme: 'dark',
          activeRuntimeEnvironmentId: 'env-1',
          floatingTerminalTrustedCwds: ['/'],
          accountCooldowns: { claude: { a: 1 } },
          pluginConsents: {}
        }
      },
      context
    )
    expect(store.updateSettings).toHaveBeenCalledWith({ theme: 'dark' }, { notifyListeners: true })
  })
})
