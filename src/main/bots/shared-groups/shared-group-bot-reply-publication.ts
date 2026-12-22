import { setTimeout } from 'node:timers/promises'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { ChatRequestError } from '../../people/chat/chat-http-request'
import { traceChatSendFailure } from '../../people/chat/chat-send-failure'
import type { SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'
import { deterministicRunReplyMessageId } from './shared-group-bot-turn-prompt'

export class BotReplyPublishError extends Error {
  /** `rejected` when the server answered no, so the reply is certainly not in the chat. */
  constructor(readonly rejected = false) {
    super('Could not confirm delivery of the Bot reply')
  }
}

async function retryReplyPublication(
  send: () => Promise<boolean>,
  signal: AbortSignal
): Promise<boolean> {
  // The same run and client message ID make retry safe when a response was lost after commit.
  const retryDelaysMs = [250, 1000]
  for (const delay of [...retryDelaysMs, null]) {
    signal.throwIfAborted()
    try {
      return await send()
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
      traceChatSendFailure('bot-reply', error)
      const rejected =
        error instanceof ChatRequestError && error.statusCode < 500 && error.statusCode !== 408
      if (delay === null || rejected) {
        throw new BotReplyPublishError(rejected)
      }
      await setTimeout(delay, undefined, { signal })
    }
  }
  throw new BotReplyPublishError()
}

export function publishClaimedBotReply({
  deps,
  claimed,
  cleanReply,
  replyMetadata,
  replyKey = claimed.run_id,
  signal,
  canPublish
}: {
  deps: SharedGroupBotRunnerDeps
  claimed: ClaimedAgentRunSnapshot
  cleanReply: string
  replyMetadata: Record<string, unknown>
  /** What makes this reply the same one on a retry, where the run ID alone does not. */
  replyKey?: string
  signal: AbortSignal
  canPublish: () => boolean
}): Promise<boolean> {
  const reply = {
    conversationId: claimed.conversation_id,
    clientMessageId: deterministicRunReplyMessageId(replyKey),
    senderBotId: claimed.bot_id,
    runId: claimed.run_id,
    leaseToken: claimed.lease_token,
    body: cleanReply,
    metadata: replyMetadata
  }
  return retryReplyPublication(async () => {
    const result = await deps.withAuth(async (auth) => {
      signal.throwIfAborted()
      // Recheck the introduction audience before each attempt.
      if (!canPublish()) {
        return false
      }
      await deps.api.sendBotReply(auth, reply)
      return true
    })
    if (result.status === 'off') {
      throw new Error('Chat session unavailable')
    }
    return result.value
  }, signal)
}
