import { useCallback, useSyncExternalStore } from 'react'
import {
  readHostKnotportUpdateState,
  subscribeHostKnotportUpdate,
  subscribeHostKnotportUpdates,
  type HostKnotportUpdate
} from './host-knotport-update'

/** The version a restart the phone asked for is heading to, while the computer is away. */
export function useHostKnotportRestartingTo(key: string): string | null {
  const restartingTo = (): string | null => {
    const entry = readHostKnotportUpdateState(key).entry
    return entry?.phase === 'restarting' ? entry.targetVersion : null
  }
  return useSyncExternalStore(useKeySubscription(key), restartingTo, restartingTo)
}

/** The keys among these whose update passes `due`, joined by newlines: a string, so only a change in
 *  that set re-renders. */
export function useDueHostKnotportUpdateKeys(
  keys: readonly string[],
  due: (update: HostKnotportUpdate) => boolean
): string {
  const dueKeys = (): string =>
    keys.filter((key) => due(readHostKnotportUpdateState(key))).join('\n')
  return useSyncExternalStore(subscribeHostKnotportUpdates, dueKeys, dueKeys)
}

export function useHostKnotportUpdate(key: string): HostKnotportUpdate {
  const snapshot = (): HostKnotportUpdate => readHostKnotportUpdateState(key)
  return useSyncExternalStore(useKeySubscription(key), snapshot, snapshot)
}

function useKeySubscription(key: string): (listener: () => void) => () => void {
  return useCallback((listener: () => void) => subscribeHostKnotportUpdate(key, listener), [key])
}
