import { useSyncExternalStore } from 'react'

let activityPopoverOpen = false
const listeners = new Set<() => void>()

export function isActivityPopoverOpen(): boolean {
  return activityPopoverOpen
}

export function setActivityPopoverOpen(nextOpen: boolean): void {
  if (activityPopoverOpen === nextOpen) {
    return
  }
  activityPopoverOpen = nextOpen
  for (const listener of listeners) {
    listener()
  }
}

export function toggleActivityPopover(): void {
  setActivityPopoverOpen(!activityPopoverOpen)
}

function subscribeActivityPopover(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useActivityPopoverOpen(): boolean {
  return useSyncExternalStore(
    subscribeActivityPopover,
    isActivityPopoverOpen,
    isActivityPopoverOpen
  )
}
