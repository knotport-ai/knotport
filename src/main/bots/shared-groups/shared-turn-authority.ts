// Whether the person a turn answers may still ask this bot. The server froze who they are when the run was
// made, but a run can wait half an hour for its owner, and they can be removed meanwhile. Asked again
// before the turn starts, on every agent it falls over to, and before its reply is posted.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import {
  readSharedChatTurnContext,
  SharedChatContextMismatchError,
  type SharedChatTurnContext
} from '../../../shared/conversations/shared-chat-context-contract'
import { isUcpTriggerKind, type ResolvedTurnToolPolicy } from './non-owner-tool-policy'

export const REQUEST_NO_LONGER_ALLOWED = 'The person who asked can no longer ask this bot here'

type AskedRun = Pick<
  ClaimedAgentRunSnapshot,
  'conversation_id' | 'bot_id' | 'requester_account_id' | 'trigger_kind'
>

/** Says no only on what this computer knows for certain; a chat it has not read yet refuses nobody. */
export function mayStillAskBot(snapshot: ChatSnapshot, run: AskedRun): boolean {
  if (snapshot.status !== 'ready') {
    return true
  }
  const group = snapshot.groups?.find(({ id }) => id === run.conversation_id)
  const direct = group
    ? undefined
    : Object.values(snapshot.conversationsByPeer).find((chat) => chat?.id === run.conversation_id)
  const requester = group?.members.find(({ accountId }) => accountId === run.requester_account_id)
  if (requester && requester.membershipState !== 'active') {
    return false
  }
  const bot = (group ?? direct)?.botMembers?.find(({ botId }) => botId === run.bot_id)
  if (!bot) {
    return true
  }
  return (
    bot.membershipState === 'active' &&
    // Narrowed to its owner since: a message that named the bot asks nothing any more.
    (run.trigger_kind !== 'mention' || bot.mentionableBy === 'members')
  )
}

export type SharedTurnAuthority = {
  /** What the server last said of this turn, or that it said nothing. */
  readonly context: SharedChatTurnContext
  isAllowed: () => boolean
  /** A heartbeat brought the run as the server knows it now. */
  renewed: (run: Pick<ClaimedAgentRunSnapshot, 'context_contract'>) => void
}

export function createSharedTurnAuthority(args: {
  claimed: ClaimedAgentRunSnapshot
  policy: ResolvedTurnToolPolicy
  mayStillAsk?: (run: AskedRun) => boolean
}): SharedTurnAuthority {
  const { claimed, policy, mayStillAsk } = args
  let context = readSharedChatTurnContext(claimed.context_contract, claimed.frozen_identity)
  let revoked = context.source === 'contract' && !context.authorized
  return {
    get context() {
      return context
    },
    isAllowed: () => {
      // The owner's own turns run with the owner's own rights, whatever is said of the chat.
      if (policy.isOwnerRequest) {
        return true
      }
      if (revoked) {
        return false
      }
      // An outside buyer is no member of the chat; the commerce rules answer for their turns.
      return isUcpTriggerKind(claimed.trigger_kind) || (mayStillAsk?.(claimed) ?? true)
    },
    renewed: (run) => {
      try {
        const now = readSharedChatTurnContext(run.context_contract, claimed.frozen_identity)
        if (now.source !== 'contract') {
          return
        }
        revoked ||= !now.authorized
        // Someone who left and came back while the run waited starts again from where they came back.
        const seenFrom = context.source === 'contract' ? context.visibleFromSequence : 0
        context = { ...now, visibleFromSequence: Math.max(seenFrom, now.visibleFromSequence) }
      } catch (error) {
        if (!(error instanceof SharedChatContextMismatchError)) {
          throw error
        }
        // It speaks of someone else, so it vouches for nobody here.
        revoked = true
      }
    }
  }
}
