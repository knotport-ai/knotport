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

export type ReplyWithheldReason = 'profile_changed' | 'profile_unverified'

const WITHHELD_BECAUSE: Record<ReplyWithheldReason, string> = {
  profile_changed: 'what the owner shares with this person changed while it was written',
  profile_unverified: 'what the owner shares with this person could not be checked'
}

/** The turn finished, but its reply was kept out of the chat and nobody there has seen it. */
export class BotReplyWithheldError extends Error {
  constructor(readonly reason: ReplyWithheldReason) {
    super(`The reply was not sent: ${WITHHELD_BECAUSE[reason]}.`)
    this.name = 'BotReplyWithheldError'
  }
}

export const PUBLISH_RETRY_DELAYS_MS = [250, 1000] as const

async function retryReplyPublication(
  send: (sending: () => void) => Promise<boolean>,
  signal: AbortSignal
): Promise<boolean> {
  // A lost response leaves it unknown whether the reply is in the chat.
  let mayBeSent = false
  // The same run and client message ID make retry safe when a response was lost after commit.
  for (const delay of [...PUBLISH_RETRY_DELAYS_MS, null]) {
    signal.throwIfAborted()
    try {
      return await send(() => (mayBeSent = true))
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
      if (error instanceof BotReplyWithheldError) {
        if (delay === null || error.reason !== 'profile_unverified') {
          throw mayBeSent ? new BotReplyPublishError() : error
        }
        await setTimeout(delay, undefined, { signal })
        continue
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
  canPublish,
  withholds
}: {
  deps: SharedGroupBotRunnerDeps
  claimed: ClaimedAgentRunSnapshot
  cleanReply: string
  replyMetadata: Record<string, unknown>
  /** What makes this reply the same one on a retry, where the run ID alone does not. */
  replyKey?: string
  signal: AbortSignal
  /** False once nobody is left to read the reply, which then ends quietly. */
  canPublish: () => boolean
  /** Asked before every attempt; a reason keeps the reply back and fails the run. */
  withholds?: () => Promise<ReplyWithheldReason | null>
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
  return retryReplyPublication(async (sending) => {
    const result = await deps.withAuth(async (auth) => {
      signal.throwIfAborted()
      // Recheck who may read the reply before each attempt, and again once the slower check is done.
      if (!canPublish()) {
        return false
      }
      const withheld = (await withholds?.()) ?? null
      signal.throwIfAborted()
      if (withheld) {
        throw new BotReplyWithheldError(withheld)
      }
      if (!canPublish()) {
        return false
      }
      sending()
      await deps.api.sendBotReply(auth, reply)
      return true
    })
    if (result.status === 'off') {
      throw new Error('Chat session unavailable')
    }
    return result.value
  }, signal)
}
