import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPrefetchedBrowserPageAttach,
  prefetchBrowserPageAttach,
  startBrowserPageDeferredAttach
} from './browser-page-deferred-attach'
import {
  clearGuestAnnotationViewportBridgeState,
  syncGuestAnnotationViewportBridge
} from '../../annotate/viewport/guest-annotation-viewport-bridge'

// Item 154: opening a browser tab must not trigger redundant serial preparePageAttach or idle annotation bridge IPCs.
describe('browser page open critical-path perf contract', () => {
  const originalWindow = globalThis.window

  afterEach(() => {
    clearPrefetchedBrowserPageAttach('page-prefetch-1')
    clearPrefetchedBrowserPageAttach('page-prefetch-2')
    clearGuestAnnotationViewportBridgeState('page-bridge-1')
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window')
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true
      })
    }
    vi.restoreAllMocks()
  })

  it('reuses a prefetched preparePageAttach promise so mount issues zero extra IPC round-trips', async () => {
    const preparePageAttach = vi.fn(async () => 'data:text/html,knotport-browser-attach-token-1')
    Object.defineProperty(globalThis, 'window', {
      value: { api: { browser: { preparePageAttach } } },
      configurable: true,
      writable: true
    })

    const partition = 'persist:knotport-browser'
    const url = 'file:///tmp/preview.html'
    prefetchBrowserPageAttach({ browserPageId: 'page-prefetch-1', partition, url })
    expect(preparePageAttach).toHaveBeenCalledTimes(1)

    let assignedSrc = ''
    const dataset: Record<string, string | undefined> = {}
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: deferred attach reads only dataset, isConnected, getAttribute and src.
    const webview = {
      dataset,
      isConnected: true,
      getAttribute: (name: string) => (name === 'partition' ? partition : null),
      get src() {
        return assignedSrc
      },
      set src(value: string) {
        assignedSrc = value
      }
    } as unknown as Electron.WebviewTag

    startBrowserPageDeferredAttach({
      webview,
      browserTabId: 'page-prefetch-1',
      initialUrl: url,
      lastKnownWebviewUrlRef: { current: url },
      onFailed: vi.fn()
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(preparePageAttach).toHaveBeenCalledTimes(1)
    expect(assignedSrc).toBe('data:text/html,knotport-browser-attach-token-1')
    expect(dataset.knotportAttachWaiting).toBeUndefined()
  })

  it('skips no-op annotation viewport bridge IPCs on clean open and sends disable only after activation', () => {
    const setAnnotationViewportBridge = vi.fn(async () => true)
    const transport = {
      setAnnotationViewportBridge,
      armGrab: vi.fn(),
      cancelGrab: vi.fn(),
      subscribeGrabEvent: vi.fn(() => () => {})
    }

    // Repeated idle syncs during mount, attach, and dom-ready must send 0 IPCs.
    for (let i = 0; i < 4; i++) {
      syncGuestAnnotationViewportBridge({
        toolTargetId: 'page-bridge-1',
        annotations: [],
        pendingPayload: null,
        selectedPayloads: [],
        surfaceActive: true,
        token: 'tok-1',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test transport stubs only bridge methods.
        transport: transport as unknown as Parameters<
          typeof syncGuestAnnotationViewportBridge
        >[0]['transport']
      })
    }
    expect(setAnnotationViewportBridge).toHaveBeenCalledTimes(0)

    // Activating with a pending selection sends 1 IPC; clearing sends 1 disable IPC; subsequent idle syncs send 0.
    const pendingPayload = {
      page: { capturedAt: 1, sanitizedUrl: 'file:///tmp/preview.html' },
      target: {
        isFixed: false,
        rectPage: { x: 0, y: 0, width: 10, height: 10 },
        rectViewport: { x: 0, y: 0, width: 10, height: 10 }
      }
    }
    syncGuestAnnotationViewportBridge({
      toolTargetId: 'page-bridge-1',
      annotations: [],
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal payload fields read by bridge sync.
      pendingPayload: pendingPayload as unknown as Parameters<
        typeof syncGuestAnnotationViewportBridge
      >[0]['pendingPayload'],
      selectedPayloads: [],
      surfaceActive: true,
      token: 'tok-1',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test transport stubs only bridge methods.
      transport: transport as unknown as Parameters<
        typeof syncGuestAnnotationViewportBridge
      >[0]['transport']
    })
    expect(setAnnotationViewportBridge).toHaveBeenCalledTimes(1)

    syncGuestAnnotationViewportBridge({
      toolTargetId: 'page-bridge-1',
      annotations: [],
      pendingPayload: null,
      selectedPayloads: [],
      surfaceActive: true,
      token: 'tok-1',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test transport stubs only bridge methods.
      transport: transport as unknown as Parameters<
        typeof syncGuestAnnotationViewportBridge
      >[0]['transport']
    })
    expect(setAnnotationViewportBridge).toHaveBeenCalledTimes(2)

    syncGuestAnnotationViewportBridge({
      toolTargetId: 'page-bridge-1',
      annotations: [],
      pendingPayload: null,
      selectedPayloads: [],
      surfaceActive: true,
      token: 'tok-1',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test transport stubs only bridge methods.
      transport: transport as unknown as Parameters<
        typeof syncGuestAnnotationViewportBridge
      >[0]['transport']
    })
    expect(setAnnotationViewportBridge).toHaveBeenCalledTimes(2)
  })
})
