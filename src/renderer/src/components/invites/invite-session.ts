// One signed-in stretch of one account. What an invite window learned in one never carries into the next,
// also when the same account comes back.
import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'

/** Compare by identity: every sign-in makes a new one. */
export type InviteSession = { accountId: string; generation: number }

type AuthState = Pick<ReturnType<typeof useAppStore.getState>, 'knotportProfileAuthStatus'>

let current: InviteSession | null = null
let currentKey: string | null = null
let generation = 0
const listeners = new Set<(previous: InviteSession | null) => void>()

function follow({ knotportProfileAuthStatus: status }: AuthState): void {
  const accountId = status?.state === 'connected' ? status.cloud?.userId : undefined
  const key = accountId ? JSON.stringify([status?.activeProfileId, accountId]) : null
  if (key === currentKey) {
    return
  }
  const previous = current
  generation += 1
  currentKey = key
  current = accountId ? { accountId, generation } : null
  for (const listener of listeners) {
    listener(previous)
  }
}

follow(useAppStore.getState())
useAppStore.subscribe(follow)

export function currentInviteSession(): InviteSession | null {
  return current
}

export function onInviteSessionChange(
  listener: (previous: InviteSession | null) => void
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useInviteSession(): InviteSession | null {
  return useSyncExternalStore(onInviteSessionChange, currentInviteSession)
}

/** For a button that stays on screen after its window: it does nothing once the account changed. */
export function inThisInviteSession(action: () => void): () => void {
  const session = current
  return () => {
    if (session === current) {
      action()
    }
  }
}
