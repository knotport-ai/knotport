import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { SharedChatTurnContext } from '../../../shared/conversations/shared-chat-context-contract'
import { isUcpTriggerKind, type ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { SharedChatMemoryTurn } from './shared-chat-memory'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import type { SharedConversationHistoryEntry } from './conversation-attribution-prompt'

/** An entry as someone who joined at `from` may read it, or null where any of its words are older. */
function readableFrom(
  from: number,
  entry: SharedConversationHistoryEntry
): SharedConversationHistoryEntry | null {
  // Several short messages in a row are one entry, placed by its last: it is as old as its first.
  const first = entry.burst ? entry.burst.from_seq : entry.sequence
  if (from > 0 && (first === null || first < from)) {
    return null
  }
  const answered = entry.inReplyTo
  // The words of an older message it answers stay out, and so do those of one too old to be found here.
  return answered && from > 0 && (answered.sequence === null || answered.sequence < from)
    ? { ...entry, inReplyTo: { ...answered, author: null, snippet: '' } }
    : entry
}

/** The messages a turn quotes and the chat's memory from before them, as far back as its requester may
 *  read. The chat is the same for everyone; only how much of it they may see is theirs. */
export async function readRunChatHistory(args: {
  claimed: ClaimedAgentRunSnapshot
  context: SharedConversationContextSnapshot
  deps: Pick<SharedGroupBotRunnerDeps, 'readChatMemory' | 'onError'>
  policy: ResolvedTurnToolPolicy
  turnContext: SharedChatTurnContext
}): Promise<{
  recentMessages: readonly SharedConversationHistoryEntry[]
  chatMemory: readonly SharedChatMemoryTurn[]
}> {
  const { claimed, context, deps, policy, turnContext } = args
  const from =
    turnContext.source === 'contract' && !policy.isOwnerRequest
      ? turnContext.visibleFromSequence
      : 0
  const recentMessages = context.recentMessages.flatMap((entry) => readableFrom(from, entry) ?? [])
  if (!deps.readChatMemory || isUcpTriggerKind(claimed.trigger_kind)) {
    return { recentMessages, chatMemory: [] }
  }
  const beforeSequence = Math.min(
    claimed.frozen_identity.trigger_message_sequence,
    ...recentMessages.flatMap(({ sequence }) => (sequence === null ? [] : [sequence]))
  )
  try {
    const chatMemory = await deps.readChatMemory({ claimed, context: turnContext, beforeSequence })
    return { recentMessages, chatMemory }
  } catch (error) {
    // The turn still has the chat's own recent messages.
    deps.onError?.(error)
    return { recentMessages, chatMemory: [] }
  }
}
