import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'

/**
 * Preloadable lazy boundary for the retained browser overlay layer.
 * Using `lazyWithPreload` renders the resolved module synchronously on first browser open,
 * avoiding React 19's ~300ms Suspense reveal throttle while keeping it out of the boot graph.
 */
export const LazyRetainedBrowserPaneOverlayLayer = lazyWithPreload(() =>
  import('./BrowserPaneOverlayLayer').then((module) => ({
    default: module.RetainedBrowserPaneOverlayLayer
  }))
)

let idlePreloadStarted = false

/** Starts loading the browser overlay chunk immediately so first tab open avoids Suspense throttling. */
export function preloadBrowserPaneOverlayLayer(): void {
  idlePreloadStarted = true
  LazyRetainedBrowserPaneOverlayLayer.preload()
}

/** One-shot post-boot idle preload; registers no recurring timers and cancels cleanly on unmount. */
export function scheduleBrowserPaneOverlayPreload(delayMs = 400): () => void {
  if (idlePreloadStarted || typeof window === 'undefined') {
    return () => {}
  }
  let cancelled = false
  let idleHandle: number | null = null
  const start = (): void => {
    if (cancelled) {
      return
    }
    preloadBrowserPaneOverlayLayer()
  }
  const timer = window.setTimeout(() => {
    if (cancelled) {
      return
    }
    if (typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(start, { timeout: 1000 })
    } else {
      start()
    }
  }, delayMs)
  return () => {
    cancelled = true
    window.clearTimeout(timer)
    if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandle)
    }
  }
}
