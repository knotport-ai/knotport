import { useSyncExternalStore } from 'react'

// A portal keeps recovery actions in their own chat context while the footer owns their position.
let target: HTMLSpanElement | null = null
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function bindUsageLimitFooter(node: HTMLSpanElement | null): void {
  target = node
  for (const listener of listeners) {
    listener()
  }
}
export function useUsageLimitFooter() {
  return useSyncExternalStore(subscribe, () => target)
}
