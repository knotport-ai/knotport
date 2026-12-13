import { useCallback, useSyncExternalStore } from 'react'
import { recomputeOn } from '@/lib/recompute-on'
import { useAppStore } from '@/store'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type { AgentStatusProjection } from '@/store/slices/agent-status/projection/agent-status-projection'

export type ConversationTabLiveStatus =
  | 'needs_you'
  | 'working'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'idle'

function resolveSingleTabStatus(
  tab: ConversationAssociatedTab,
  projection: AgentStatusProjection
): ConversationTabLiveStatus {
  const candidateKeys = new Set<string>()
  if (tab.tabId) {
    for (const key of projection.tabKeys(tab.tabId)) {
      candidateKeys.add(key)
    }
    candidateKeys.add(tab.tabId)
  }
  if (tab.sessionId) {
    for (const key of projection.tabKeys(`agent-session:${tab.sessionId}`)) {
      candidateKeys.add(key)
    }
    for (const key of projection.handleKeys(tab.sessionId)) {
      candidateKeys.add(key)
    }
    candidateKeys.add(`agent-session:${tab.sessionId}`)
    candidateKeys.add(tab.sessionId)
  }

  let best: ConversationTabLiveStatus | null = null
  const rank: Record<ConversationTabLiveStatus, number> = {
    needs_you: 5,
    working: 4,
    failed: 3,
    waiting: 2,
    done: 1,
    idle: 0
  }

  for (const key of candidateKeys) {
    const row = projection.row(key)
    if (!row) {
      continue
    }
    let next: ConversationTabLiveStatus
    const failed =
      row.entry.mainAgent?.state === 'done' &&
      (row.entry.mainAgent.outcome === 'failure' || Boolean(row.entry.mainAgent.failure))
    if (failed) {
      next = 'failed'
    } else if (row.entry.state === 'blocked') {
      next = 'needs_you'
    } else if (row.entry.state === 'working') {
      next = 'working'
    } else if (row.entry.state === 'done') {
      next = 'done'
    } else {
      next = 'waiting'
    }
    if (!best || rank[next] > rank[best]) {
      best = next
    }
  }

  if (best) {
    return best
  }
  return tab.kind === 'agent-chat' ? 'waiting' : 'idle'
}

/** Subscribes to live agent status projection for a conversation's associated tabs. */
export function useConversationTabStatuses(
  tabs: readonly ConversationAssociatedTab[]
): ReadonlyMap<string, ConversationTabLiveStatus> {
  const projection = useAppStore((s) => s.agentStatusByPaneKey.projection)
  const subscribe = useCallback(
    (listener: () => void) => projection.subscribeChanges(() => listener()),
    [projection]
  )
  const getVersion = useCallback(() => projection.changeCursor(), [projection])
  // Trigger re-render only when the projection's change cursor advances.
  const version = useSyncExternalStore(subscribe, getVersion, getVersion)

  return recomputeOn([version], () => {
    const map = new Map<string, ConversationTabLiveStatus>()
    for (const tab of tabs) {
      map.set(tab.id, resolveSingleTabStatus(tab, projection))
    }
    return map
  })
}
