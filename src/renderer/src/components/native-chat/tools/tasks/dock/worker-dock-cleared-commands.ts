import { useSyncExternalStore } from 'react'

// Finished background commands put away in this window, by session. A command run again is a new
// row, so it shows again; the transcript keeps every run either way.
const cleared = new Map<string, ReadonlySet<string>>()
const listeners = new Set<() => void>()
const NONE: ReadonlySet<string> = new Set()

export function clearWorkerDockCommandRow(sessionId: string, rowId: string): void {
  const next = new Set(cleared.get(sessionId))
  next.add(rowId)
  cleared.set(sessionId, next)
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useClearedWorkerDockCommandRows(sessionId: string): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => cleared.get(sessionId) ?? NONE)
}
