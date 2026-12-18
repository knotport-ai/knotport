import type { ChatSnapshot } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'

// A picker opened during startup waits this long for the first chat snapshot before giving up.
export const STARTUP_SNAPSHOT_WAIT_MS = 5_000

/**
 * Before main's first snapshot arrives the account is unknown, not absent. Resolves `true` once
 * the snapshot is ready for `accountId`, `false` when it settles on another account or stays
 * unavailable for the whole wait.
 */
export function awaitAccountSnapshot(
  getSnapshot: () => ChatSnapshot,
  listeners: Set<() => void>,
  accountId: AccountId,
  waitMs = STARTUP_SNAPSHOT_WAIT_MS
): Promise<boolean> {
  const current = getSnapshot()
  if (current.status === 'ready') {
    return Promise.resolve(current.accountId === accountId)
  }
  return new Promise((resolve) => {
    const settle = (ok: boolean): void => {
      listeners.delete(onChange)
      globalThis.clearTimeout(timer)
      resolve(ok)
    }
    const onChange = (): void => {
      const next = getSnapshot()
      if (next.status === 'ready') {
        settle(next.accountId === accountId)
      }
    }
    const timer = globalThis.setTimeout(() => settle(false), waitMs)
    listeners.add(onChange)
  })
}
