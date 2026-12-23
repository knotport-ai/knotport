// How a bot's run in a chat ended, as the chat shows it.
import type { BotId, ServerMessageId } from './chat-view'

export type EndedAgentRunView = {
  runId: string
  botId: BotId
  outcome: 'completed' | 'quiet' | 'failed' | 'canceled'
  replyPublishFailed?: boolean
  /** Why the server says it was canceled. */
  cancelCode?: string
  replyMessageId: ServerMessageId | null
  triggerMessageId: ServerMessageId | null
}
