import {
  callerFor,
  envelope,
  type ConversationChat
} from '../../external-conversations/external-conversation-chat'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'

/** Takes back a message still waiting behind another turn, so it never runs for a turn that ended. */
export async function withdrawQueuedTurn(
  chat: ConversationChat & Partial<Pick<StructuredAgentSessionHost, 'queuedMessageDelete'>>,
  sessionId: string,
  messageId: string
): Promise<void> {
  const fields = { messageId }
  const withdrawal = envelope(chat, { sessionId }, 'agentSession.queuedMessageDelete', fields)
  if (withdrawal) {
    // Already sent, or its chat is gone: either way nothing is left waiting.
    await chat
      .queuedMessageDelete?.(callerFor({ sessionId }), { envelope: withdrawal, ...fields })
      .catch(() => null)
  }
}
