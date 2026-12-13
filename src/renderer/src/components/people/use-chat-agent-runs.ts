// Renderer hooks subscribing to live active and recently ended Bot runs for a 1:1 DM or group.
import { useCallback, useSyncExternalStore } from 'react'
import type {
  ActiveAgentRunView,
  ConversationId,
  EndedAgentRunView
} from '../../../../shared/conversations/chat-view'
import { getChatClientStore } from './chat-client-store'

const EMPTY_RUNS: readonly ActiveAgentRunView[] = []
const EMPTY_ENDED_RUNS: readonly EndedAgentRunView[] = []

// The store keeps each conversation's run list identical until it changes, so these selections stay
// put while other conversations tick.
export function useChatAgentRuns(
  conversationId: ConversationId | null | undefined
): readonly ActiveAgentRunView[] {
  const store = getChatClientStore()
  const select = useCallback((): readonly ActiveAgentRunView[] => {
    const snapshot = store.getSnapshot()
    if (!conversationId || snapshot.status !== 'ready') {
      return EMPTY_RUNS
    }
    return snapshot.activeAgentRunsByConversation?.[conversationId] ?? EMPTY_RUNS
  }, [store, conversationId])
  return useSyncExternalStore(store.subscribe, select, select)
}

export function useChatEndedAgentRuns(
  conversationId: ConversationId | null | undefined
): readonly EndedAgentRunView[] {
  const store = getChatClientStore()
  const select = useCallback((): readonly EndedAgentRunView[] => {
    const snapshot = store.getSnapshot()
    if (!conversationId || snapshot.status !== 'ready') {
      return EMPTY_ENDED_RUNS
    }
    return snapshot.recentlyEndedAgentRunsByConversation?.[conversationId] ?? EMPTY_ENDED_RUNS
  }, [store, conversationId])
  return useSyncExternalStore(store.subscribe, select, select)
}
