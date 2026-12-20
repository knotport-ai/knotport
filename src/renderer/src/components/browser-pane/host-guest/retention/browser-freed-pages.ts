import { useSyncExternalStore } from 'react'

const freedBrowserPageIds = new Set<string>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function markBrowserPageFreed(pageId: string): void {
  if (freedBrowserPageIds.has(pageId)) {
    return
  }
  freedBrowserPageIds.add(pageId)
  emit()
}

export function clearBrowserPageFreed(pageId: string): void {
  if (!freedBrowserPageIds.delete(pageId)) {
    return
  }
  emit()
}

export function isBrowserPageFreed(pageId: string): boolean {
  return freedBrowserPageIds.has(pageId)
}

export function getFreedBrowserPageCount(): number {
  return freedBrowserPageIds.size
}

export function subscribeFreedBrowserPages(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useIsBrowserPageFreed(pageId: string): boolean {
  return useSyncExternalStore(
    subscribeFreedBrowserPages,
    () => freedBrowserPageIds.has(pageId),
    () => false
  )
}

export function useAnyBrowserPageFreed(pageIds: readonly string[]): boolean {
  return useSyncExternalStore(
    subscribeFreedBrowserPages,
    () => pageIds.some((pageId) => freedBrowserPageIds.has(pageId)),
    () => false
  )
}

export function resetFreedBrowserPagesForTest(): void {
  if (freedBrowserPageIds.size === 0) {
    return
  }
  freedBrowserPageIds.clear()
  emit()
}
