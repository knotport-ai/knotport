import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import type { ChatServiceAgentRunBridge } from './chat-service-agent-runs'
import type { ActiveChatSession } from './chat-session-runner'
import type { ChatServicePorts } from './chat-service-ports'

export function chatSessionSnapshot(
  s: ActiveChatSession | null,
  ports: ChatServicePorts,
  agentRuns: ChatServiceAgentRunBridge,
  revision: number
): ChatSnapshot {
  return s
    ? {
        status: 'ready',
        accountId: s.accountId,
        reachable: s.reachable,
        realtimeConnected: s.realtimeConnected,
        botDirectory: ports.botDirectory?.(),
        conversationsByPeer: s.store.listConversationsByPeer(),
        groups: s.store.listGroups(),
        botSessionIdsByConversation: s.store.listBotSessionIdsByConversation(),
        activeAgentRunsByConversation: agentRuns.snapshotActiveRunsForSession(),
        recentlyEndedAgentRunsByConversation: agentRuns.snapshotEndedRuns(),
        revision
      }
    : { status: 'off' }
}
