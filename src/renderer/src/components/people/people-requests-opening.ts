// Opens the sidebar's Requests from anywhere, on the person a Nearby request waits for.
import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'

/** Whose request is meant, as far as it is known. */
export type WantedPeopleRequests = { name: string | null }

let wanted: WantedPeopleRequests | null = null
const listeners = new Set<() => void>()

function emit(next: WantedPeopleRequests | null): void {
  wanted = next
  for (const listener of listeners) {
    listener()
  }
}

export function openPeopleRequests(name: string | null): void {
  const state = useAppStore.getState()
  // The list has to be on screen before its panel can be.
  state.setSidebarBody('workspaces')
  state.setSidebarPage('people')
  if (!state.sidebarOpen) {
    state.setSidebarOpen(true)
  }
  emit({ name })
}

export function closePeopleRequests(): void {
  if (wanted) {
    emit(null)
  }
}

export function useWantedPeopleRequests(): WantedPeopleRequests | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => wanted
  )
}
