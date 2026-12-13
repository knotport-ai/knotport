import { describe, expect, it, vi } from 'vitest'

const desktopListeners = new Set<() => void>()
let serveChannels: (channels: ReadonlySet<string>) => void = () => undefined

vi.mock('../../../../../preload/desktop-api', () => ({
  desktopApi: {
    people: {
      snapshot: async () => 'desktop-snapshot',
      onChanged: (callback: () => void) => {
        desktopListeners.add(callback)
        return () => desktopListeners.delete(callback)
      }
    }
  }
}))
vi.mock('./electron-renderer-shim', () => ({
  loadServedDesktopChannels: () =>
    new Promise((resolve) => {
      serveChannels = resolve
    }),
  isDesktopChannelNotServed: () => false
}))
vi.mock('./desktop-native-requests', () => ({ startDesktopNativeRequests: () => undefined }))

// The window mounts before the local runtime answers; its first reads must not stick to web stubs.
describe('installTauriDesktopForwarding', () => {
  it('holds early calls for forwarding and moves early subscriptions onto it', async () => {
    const { installTauriDesktopForwarding } = await import('./tauri-desktop-api')
    const webListeners = new Set<() => void>()
    const target: Record<string, unknown> = {
      people: {
        snapshot: async () => ({ status: 'off' }),
        onChanged: (callback: () => void) => {
          webListeners.add(callback)
          return () => webListeners.delete(callback)
        }
      }
    }
    installTauriDesktopForwarding(target)
    const people = target.people as {
      snapshot: () => Promise<unknown>
      onChanged: (callback: () => void) => () => void
    }
    const early = people.snapshot()
    const listener = vi.fn()
    const unsubscribe = people.onChanged(listener)
    expect(webListeners.size).toBe(1)

    await vi.waitFor(() => serveChannels(new Set(['people:snapshot', 'people:changed'])))
    await expect(early).resolves.toBe('desktop-snapshot')
    await vi.waitFor(() => expect(desktopListeners.size).toBe(1))
    unsubscribe()
    expect(desktopListeners.size).toBe(0)
    expect(webListeners.size).toBe(0)
  })
})
