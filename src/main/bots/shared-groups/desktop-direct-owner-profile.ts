import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { ContactProfileRead } from '../../people/contact-visible-profile'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'

/** Asks the service what this contact may read about the owner now, never a copy kept here. */
export type ReadSharedOwnerProfile = (
  owner: AccountId,
  recipient: AccountId
) => Promise<ContactProfileRead>

/**
 * Binds the owner's profile to the verified trigger and the current DM audience. Null on every turn that
 * is not the owner's own mention of their Bot in a 1:1 chat. The words of the message decide nothing here:
 * who may be told is a matter of access, and when to tell it is the model's to judge.
 */
export function createDesktopDirectOwnerProfileReader(
  chat: Pick<ChatService, 'snapshot'>,
  isCurrent: () => boolean,
  readSharedOwnerProfile?: ReadSharedOwnerProfile
): NonNullable<SharedGroupBotRunnerDeps['resolveDirectOwnerProfile']> {
  return async (claimed, context) => {
    if (!isOwnerMentionInDirectChat(claimed, context) || !isCurrent()) {
      return null
    }
    const owner = claimed.owner_account_id
    const before = chat.snapshot()
    if (before.status !== 'ready' || before.accountId !== owner) {
      return { status: 'unverified' }
    }
    const peer = directPeerOf(before, claimed, context)
    if (!peer) {
      return null
    }
    const read = (await readSharedOwnerProfile?.(owner, peer)) ?? { status: 'withheld' }
    const after = chat.snapshot()
    // The chat may have ended, or the account changed, while the service was asked.
    if (
      !isCurrent() ||
      after.status !== 'ready' ||
      after.accountId !== owner ||
      directPeerOf(after, claimed, context) !== peer
    ) {
      return { status: 'unverified' }
    }
    if (read.status !== 'shared') {
      return read
    }
    const displayName = claimed.frozen_identity.requester_display_name.trim()
    return {
      status: 'shared',
      profile: {
        ...read.profile,
        displayName: displayName && displayName !== owner ? displayName : read.profile.displayName
      }
    }
  }
}

function isOwnerMentionInDirectChat(
  claimed: ClaimedAgentRunSnapshot,
  context: SharedConversationContextSnapshot
): boolean {
  const identity = claimed.frozen_identity
  const owner = identity.owner_account_id
  return (
    context.kind === 'direct' &&
    identity.is_owner_request === true &&
    identity.requester_account_id === owner &&
    context.triggerSenderAccountId === owner &&
    identity.trigger_kind === 'mention' &&
    !identity.joined_in &&
    !identity.from_bot_id &&
    claimed.owner_account_id === owner &&
    claimed.requester_account_id === owner &&
    claimed.trigger_kind === identity.trigger_kind &&
    claimed.bot_id === identity.bot_id &&
    claimed.conversation_id === identity.conversation_id &&
    context.conversationId === identity.conversation_id &&
    claimed.trigger_message_id === identity.trigger_message_id
  )
}

/** The other person in the chat, while they and the Bot are both still in it. */
function directPeerOf(
  snapshot: Extract<ChatSnapshot, { status: 'ready' }>,
  claimed: ClaimedAgentRunSnapshot,
  context: SharedConversationContextSnapshot
): AccountId | null {
  const owner = claimed.owner_account_id
  const direct = Object.values(snapshot.conversationsByPeer).find(
    (conversation) => conversation?.id === claimed.conversation_id
  )
  return direct?.peerActive &&
    direct.peerAccountId === context.scopeId &&
    direct.peerAccountId !== owner &&
    direct.botMembers?.some(
      (member) =>
        member.botId === claimed.bot_id &&
        member.ownerAccountId === owner &&
        member.membershipState === 'active'
    )
    ? direct.peerAccountId
    : null
}
