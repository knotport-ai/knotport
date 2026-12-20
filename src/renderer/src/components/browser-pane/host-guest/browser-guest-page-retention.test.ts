import { afterEach, expect, it, vi } from 'vitest'
import { collectRendererMemoryProfileCounts } from '../../../diagnostics/memory/renderer-memory-profile'
import {
  reportBrowserGuestVisibility,
  setBrowserGuestPinnedResolver,
  setBrowserGuestVisible
} from './browser-guest-activity'
import { requestBrowserGuestDiscard } from './browser-guest-page-retention'
import {
  clearBrowserPageFreed,
  isBrowserPageFreed,
  resetFreedBrowserPagesForTest
} from './retention/browser-freed-pages'
import {
  discardPersistentWebview,
  isBrowserPageRendererRecoveryPending,
  registerPersistentWebview,
  unregisterPersistentWebview
} from './webview-registry'

afterEach(() => {
  resetFreedBrowserPagesForTest()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('retains the recovery marker when a parked guest is destroyed without committing discard', async () => {
  vi.stubGlobal('window', {
    api: {
      browser: {
        reserveGuestDiscard: () => new Promise<boolean>(() => {}),
        acknowledgeGuestRemoval: async () => false
      }
    }
  })
  const guest = Object.assign(new EventTarget(), { isConnected: true, getWebContentsId: () => 1 })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parked registry observes only the guest ID, attachment and events.
  const webview = guest as unknown as Electron.WebviewTag
  registerPersistentWebview('parked-page', webview)
  try {
    const discard = discardPersistentWebview('parked-page', webview, 1)
    guest.dispatchEvent(new Event('destroyed'))
    expect(isBrowserPageRendererRecoveryPending('parked-page')).toBe(false)
    expect(await discard).toBe(false)
    expect(isBrowserPageRendererRecoveryPending('parked-page')).toBe(true)
  } finally {
    unregisterPersistentWebview('parked-page')
  }
})

it('settles a missing discard reply on native destruction or the renderer deadline', async () => {
  vi.useFakeTimers()
  const replies: ((discarded: boolean) => void)[] = []
  const acknowledged = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  vi.stubGlobal('window', {
    api: {
      browser: {
        reserveGuestDiscard: () => new Promise<boolean>((resolve) => replies.push(resolve)),
        acknowledgeGuestRemoval: acknowledged
      }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: retirement only observes DOM events on the guest.
  const guest = new EventTarget() as Electron.WebviewTag

  const first = requestBrowserGuestDiscard('page-a', guest, 1)
  guest.dispatchEvent(new Event('destroyed'))
  expect(await first).toBe(true)
  expect(vi.getTimerCount()).toBe(0)

  const recover = vi.fn()
  const unrelated = requestBrowserGuestDiscard('page-a', guest, 2, undefined, recover)
  guest.dispatchEvent(new Event('destroyed'))
  expect(await unrelated).toBe(false)
  expect(recover).toHaveBeenCalledTimes(1)

  const second = requestBrowserGuestDiscard('page-a', guest, 3)
  vi.advanceTimersByTime(6_000)
  expect(await second).toBe(false)
  replies[2]?.(true)
  expect(await second).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('reports pinned status, tracks freed pages on discard, and exposes browserGuests memory profile counts', async () => {
  const reports: unknown[] = []
  vi.stubGlobal('window', {
    api: {
      browser: {
        reportGuestVisibility: (payload: unknown) => reports.push(payload),
        reserveGuestDiscard: async () => true,
        acknowledgeGuestRemoval: async () => true
      }
    }
  })
  const resetPinned = setBrowserGuestPinnedResolver((pageId) => pageId === 'pinned-page')
  const guest = Object.assign(new EventTarget(), {
    isConnected: true,
    getWebContentsId: () => 42,
    remove: vi.fn(),
    style: { pointerEvents: '' }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test webview stub.
  const webview = guest as unknown as Electron.WebviewTag
  registerPersistentWebview('sleep-page', webview)
  setBrowserGuestVisible('sleep-page', false)
  try {
    expect(reports.at(-1)).toMatchObject({
      browserPageId: 'sleep-page',
      webContentsId: 42,
      visible: false,
      pinned: false
    })
    const beforeCounts = collectRendererMemoryProfileCounts()
    expect(beforeCounts['browserGuests.liveGuests']).toBe(1)
    expect(beforeCounts['browserGuests.hiddenLiveGuests']).toBe(1)
    expect(beforeCounts['browserGuests.freedPages']).toBe(0)

    expect(await discardPersistentWebview('sleep-page', webview, 42)).toBe(true)
    expect(isBrowserPageFreed('sleep-page')).toBe(true)
    const afterCounts = collectRendererMemoryProfileCounts()
    expect(afterCounts['browserGuests.liveGuests']).toBe(0)
    expect(afterCounts['browserGuests.hiddenLiveGuests']).toBe(0)
    expect(afterCounts['browserGuests.freedPages']).toBe(1)

    clearBrowserPageFreed('sleep-page')
    expect(isBrowserPageFreed('sleep-page')).toBe(false)

    // Pinned page reports pinned: true.
    registerPersistentWebview('pinned-page', webview)
    reportBrowserGuestVisibility('pinned-page')
    expect(reports.at(-1)).toMatchObject({
      browserPageId: 'pinned-page',
      pinned: true
    })
  } finally {
    unregisterPersistentWebview('sleep-page')
    unregisterPersistentWebview('pinned-page')
    resetPinned()
  }
})
