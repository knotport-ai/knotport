import { useEffect, useSyncExternalStore } from 'react'
import type {
  CollaborationCapabilities,
  CollaborationChange
} from '../../../../shared/conversations/collaboration-wire'

type Entry = { value: CollaborationCapabilities | null; loading: boolean }

const byAccount = new Map<string, Entry>()
const listeners = new Set<() => void>()
let stopListening: (() => void) | null = null

function publish(accountId: string, entry: Entry): void {
  byAccount.set(accountId, entry)
  for (const listener of listeners) {
    listener()
  }
}

async function load(accountId: string): Promise<void> {
  const api = window.api?.collaboration
  const previous = byAccount.get(accountId)
  if (!api || previous?.loading) {
    return
  }
  byAccount.set(accountId, { value: previous?.value ?? null, loading: true })
  const result = await api.capabilities().catch(() => null)
  // An unreachable service keeps the last answer, so a dropped connection never hides the shelf.
  publish(accountId, {
    value: result?.ok ? result.value : (previous?.value ?? null),
    loading: false
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  stopListening ??=
    window.api?.collaboration?.onChanged(({ accountId, collections }: CollaborationChange) => {
      const known = accountId ? byAccount.get(accountId) : undefined
      if (accountId && known && (!known.value || collections.includes('spaces'))) {
        void load(accountId)
      }
    }) ?? null
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopListening?.()
      stopListening = null
    }
  }
}

/** What this account's server offers for shared docs and files; null until the first answer. */
export function useCollaborationCapabilities(
  accountId: string | null
): CollaborationCapabilities | null {
  const value = useSyncExternalStore(subscribe, () =>
    accountId ? (byAccount.get(accountId)?.value ?? null) : null
  )
  useEffect(() => {
    if (accountId && !byAccount.get(accountId)?.value) {
      void load(accountId)
    }
  }, [accountId])
  return value
}

export function resetCollaborationCapabilitiesForTests(): void {
  byAccount.clear()
}
