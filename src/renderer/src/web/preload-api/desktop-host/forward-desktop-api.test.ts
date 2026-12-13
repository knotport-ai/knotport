import { describe, expect, it, vi } from 'vitest'
import { DesktopChannelNotServedError } from './electron-renderer-shim'
import { forwardDesktopApi } from './forward-desktop-api'

vi.mock('../../runtime/client/web-runtime-calls', () => ({ callRuntimeResult: vi.fn() }))
vi.mock('../../runtime/client/web-runtime-session', () => ({
  getClientForEnvironment: vi.fn(),
  requireActiveEnvironmentOrNull: () => null
}))

const notServed = (channel: string) => () =>
  Promise.reject(new DesktopChannelNotServedError(channel))

// The desktop table must never replace a working implementation with a channel knotportd lacks.
describe('forwardDesktopApi', () => {
  it('uses knotportd for served channels and the existing implementation otherwise', async () => {
    const web = {
      people: { snapshot: async () => 'web-people', refresh: async () => 'web-refresh' },
      settings: { get: async () => 'web-settings' },
      fs: { readFile: async () => 'web-fs' }
    }
    const desktop = {
      people: { snapshot: async () => 'desktop-people', refresh: notServed('people:refresh') },
      settings: { get: async () => 'desktop-settings' },
      fs: { readFile: async () => 'desktop-fs' }
    }
    const served = new Set(['people:snapshot', 'settings:get'])
    const api = forwardDesktopApi(web, desktop, served)

    await expect(api.people.snapshot()).resolves.toBe('desktop-people')
    await expect(api.people.refresh()).resolves.toBe('web-refresh')
    // Kept namespaces (another line's) and namespaces with no served channel stay untouched.
    await expect(api.settings.get()).resolves.toBe('web-settings')
    expect(api.fs).toBe(web.fs)
  })

  it('falls back on synchronous failures and merges subscriptions', () => {
    const webUnsubscribe = vi.fn()
    const desktopUnsubscribe = vi.fn()
    const web = { chat: { onChanged: () => webUnsubscribe, open: () => 'web-open' } }
    const desktop = {
      chat: {
        onChanged: () => desktopUnsubscribe,
        open: () => {
          throw new DesktopChannelNotServedError('chat:open')
        }
      }
    }
    const api = forwardDesktopApi(web, desktop, new Set(['chat:changed']))
    expect(api.chat.open()).toBe('web-open')
    const unsubscribe = api.chat.onChanged()
    unsubscribe()
    expect(desktopUnsubscribe).toHaveBeenCalledOnce()
    expect(webUnsubscribe).toHaveBeenCalledOnce()
  })
})
