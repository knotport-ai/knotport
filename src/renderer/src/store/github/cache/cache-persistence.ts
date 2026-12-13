import type { StoreApi } from 'zustand'
import type { AppState } from '../../types'
import { savePersistedWorkItemsCache } from './work-items-swr-storage'

const SAVE_WINDOW_MS = 1000
const persistedStores = new WeakSet<object>()

/** Mirror PR/issue caches to main and persist bounded work-item SWR snapshots locally on a fixed window. */
export function persistGitHubCacheChanges(
  store: Pick<StoreApi<AppState>, 'getState' | 'subscribe'>
): void {
  if (persistedStores.has(store)) {
    return
  }
  persistedStores.add(store)
  let timer: ReturnType<typeof setTimeout> | null = null
  let mainCacheDirty = false
  let workItemsDirty = false
  const schedule = (): void => {
    timer ??= setTimeout(() => {
      timer = null
      const { prCache, issueCache, workItemsCache } = store.getState()
      if (mainCacheDirty) {
        mainCacheDirty = false
        window.api.cache.setGitHub({ cache: { pr: prCache, issue: issueCache } })
      }
      if (workItemsDirty) {
        workItemsDirty = false
        savePersistedWorkItemsCache(workItemsCache)
      }
    }, SAVE_WINDOW_MS)
  }
  store.subscribe((state, previous) => {
    let dirty = false
    if (state.prCache !== previous.prCache || state.issueCache !== previous.issueCache) {
      mainCacheDirty = true
      dirty = true
    }
    if (state.workItemsCache !== previous.workItemsCache) {
      workItemsDirty = true
      dirty = true
    }
    if (dirty) {
      schedule()
    }
  })
}
