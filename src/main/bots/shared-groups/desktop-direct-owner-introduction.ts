import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import { isOwnerIntroductionRequest } from './owner-introduction-request'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import type { DirectOwnerIntroduction } from './shared-group-bot-turn-prompt'

/** The owner's profile as this contact may see it, or null when it is not shared with them. */
export type ReadSharedOwnerProfile = (
  owner: AccountId,
  recipient: AccountId
) => { about: string | null } | null

export function createDesktopDirectOwnerIntroductionReader(
  chat: Pick<ChatService, 'snapshot'>,
  isCurrent: () => boolean,
  readSharedOwnerProfile?: ReadSharedOwnerProfile,
  resolveAccountName?: (accountId: AccountId) => string | null
): NonNullable<SharedGroupBotRunnerDeps['resolveDirectOwnerIntroduction']> {
  return (claimed, context) =>
    isCurrent()
      ? resolveDesktopDirectOwnerIntroduction({
          snapshot: chat.snapshot(),
          claimed,
          context,
          readSharedOwnerProfile,
          resolveAccountName
        })
      : null
}

/**
 * Binds introduction context to the verified trigger and the current DM audience. Null on every turn that
 * is not the owner asking to be introduced here.
 */
function resolveDesktopDirectOwnerIntroduction(args: {
  snapshot: ChatSnapshot
  claimed: ClaimedAgentRunSnapshot
  context: SharedConversationContextSnapshot
  readSharedOwnerProfile?: ReadSharedOwnerProfile
  resolveAccountName?: (accountId: AccountId) => string | null
}): DirectOwnerIntroduction | null {
  const { snapshot, claimed, context } = args
  const identity = claimed.frozen_identity
  const owner = identity.owner_account_id
  if (
    context.kind !== 'direct' ||
    snapshot.status !== 'ready' ||
    snapshot.accountId !== owner ||
    !identity.is_owner_request ||
    identity.requester_account_id !== owner ||
    context.triggerSenderAccountId !== owner ||
    identity.trigger_kind !== 'mention' ||
    identity.joined_in ||
    identity.from_bot_id ||
    claimed.owner_account_id !== owner ||
    claimed.requester_account_id !== owner ||
    claimed.trigger_kind !== identity.trigger_kind ||
    claimed.bot_id !== identity.bot_id ||
    claimed.conversation_id !== identity.conversation_id ||
    context.conversationId !== identity.conversation_id ||
    claimed.trigger_message_id !== identity.trigger_message_id
  ) {
    return null
  }
  const direct = Object.values(snapshot.conversationsByPeer).find(
    (conversation) => conversation?.id === claimed.conversation_id
  )
  if (
    !direct?.peerActive ||
    direct.peerAccountId !== context.scopeId ||
    direct.peerAccountId === owner ||
    !direct.botMembers?.some(
      (member) =>
        member.botId === claimed.bot_id &&
        member.ownerAccountId === owner &&
        member.membershipState === 'active'
    ) ||
    !isOwnerIntroductionRequest(
      context.triggerText,
      args.resolveAccountName?.(direct.peerAccountId)
    )
  ) {
    return null
  }
  const profile = args.readSharedOwnerProfile?.(owner, direct.peerAccountId) ?? null
  if (!profile) {
    return { shared: false }
  }
  const displayName = identity.requester_display_name.trim()
  return {
    shared: true,
    displayName: displayName && displayName !== owner ? displayName : null,
    about: profile.about
  }
}
