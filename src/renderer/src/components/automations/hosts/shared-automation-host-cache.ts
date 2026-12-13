import { useAppStore } from '@/store/index'
import { filterValidatedAutomationListByScope } from '../../../../../shared/automations/ownership/automation-list-response'
import { hostStableKey } from '../../../../../shared/automations/ownership/automation-owner-key'
import type { StableAutomationCatalogRef } from '../../../../../shared/automations/ownership/automation-owner-ref'
import { createAutomationHostCache, type AutomationHostCache } from './automation-host-cache'
import { toScopedAutomationHostRows } from './automation-host-cache-rows'
import { subscribeAutomationHostInvalidation } from './automation-host-invalidation-window-events'
import { listAuthorityScopedAutomations } from './automation-scoped-list-client'

const DESKTOP_AUTHORITY = { kind: 'desktop' } as const
const DESKTOP_SELF_REF: StableAutomationCatalogRef = {
  authority: DESKTOP_AUTHORITY,
  selector: { kind: 'self' }
}

let sharedCache: AutomationHostCache | null = null
let unsubscribeInvalidation: (() => void) | null = null
let prefetchInFlight: Promise<void> | null = null

/** Persistent host cache shared across AutomationsPage unmounts so revisits paint immediately. */
export function getSharedAutomationHostCache(): AutomationHostCache {
  if (!sharedCache) {
    sharedCache = createAutomationHostCache()
    if (typeof window !== 'undefined') {
      unsubscribeInvalidation = subscribeAutomationHostInvalidation((event) => {
        if (!sharedCache) {
          return
        }
        if (!event.selector) {
          sharedCache.invalidateAuthority(event.authority)
          return
        }
        const ref =
          event.selector.kind === 'ssh'
            ? {
                authority: event.authority,
                selector: { kind: 'ssh' as const, targetId: event.selector.targetId }
              }
            : event.selector.kind === 'orphan'
              ? { authority: event.authority, selector: { kind: 'orphan' as const } }
              : { authority: event.authority, selector: { kind: 'self' as const } }
        sharedCache.invalidateKey(hostStableKey(ref))
      })
    }
  }
  return sharedCache
}

/** Warms local desktop automations and usage summaries on idle/hover so first open skips the skeleton. */
export function prefetchDesktopAutomations(): void {
  if (typeof window === 'undefined' || typeof window.api?.runtime?.call !== 'function') {
    return
  }
  const state = useAppStore.getState()
  const cache = getSharedAutomationHostCache()
  if (
    (state.automationsPageHasCompletedInitialLoad &&
      cache.freshness(DESKTOP_SELF_REF) === 'fresh') ||
    cache.pendingRequest(DESKTOP_SELF_REF) ||
    prefetchInFlight
  ) {
    return
  }
  const fence = cache.beginRequest(DESKTOP_SELF_REF)
  const pending = listAuthorityScopedAutomations(DESKTOP_AUTHORITY)
    .then((result) => {
      const narrowed = filterValidatedAutomationListByScope(result, { kind: 'self' })
      const rows = toScopedAutomationHostRows(DESKTOP_AUTHORITY, {
        ...narrowed,
        invalidRows: result.invalidRows
      })
      cache.commit(fence, { rows, orphanCount: result.orphanCount })
      const current = useAppStore.getState()
      current.setAutomationsPageCachedAutomations(
        result.automations.filter((automation) => !automation.once)
      )
      current.setAutomationsPageHasCompletedInitialLoad(true)
    })
    .catch(() => {
      cache.abandonRequest(fence)
    })
    .finally(() => {
      if (prefetchInFlight === pending) {
        prefetchInFlight = null
      }
    })
  prefetchInFlight = pending
}

/** Test seam: clears persistent host cache state between isolated test cases. */
export function resetSharedAutomationHostCache(): void {
  unsubscribeInvalidation?.()
  unsubscribeInvalidation = null
  sharedCache?.reset()
  sharedCache = null
  prefetchInFlight = null
}
