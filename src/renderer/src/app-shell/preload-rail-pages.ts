import { prefetchDesktopAutomations } from '@/components/automations/hosts/shared-automation-host-cache'

export type PreloadableAppPage =
  | 'tasks'
  | 'automations'
  | 'artifacts'
  | 'skills'
  | 'settings'
  | 'activity'

/**
 * Core App Rail pages (Tasks, Automations, Artifacts, Skills, Settings)
 * are statically bundled into the renderer shell to avoid Vite 8 / Rolldown
 * multi-second `?rolldown-lazy=1` stalls on first navigation. Preload only
 * lightweight local data caches on hover/focus.
 */
export function preloadAppPage(page: PreloadableAppPage): void {
  if (page === 'automations') {
    prefetchDesktopAutomations()
  }
}

export function scheduleIdleAppPagePreload(): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  let cancelled = false
  const run = (): void => {
    if (!cancelled) {
      prefetchDesktopAutomations()
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(run, { timeout: 1_500 })
    return () => {
      cancelled = true
      window.cancelIdleCallback?.(handle)
    }
  }
  const timer = window.setTimeout(run, 300)
  return () => {
    cancelled = true
    window.clearTimeout(timer)
  }
}
