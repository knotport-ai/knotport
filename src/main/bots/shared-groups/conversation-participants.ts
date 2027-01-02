// Who is in a shared conversation, as one of its Bots should see them. Names are the public ones every
// member sees; the owner's private name for a contact must never enter here, because the Bot repeats it.
import type {
  BotId,
  ChatSnapshot,
  DirectConversationView,
  GroupConversationView,
  MessageMentionView,
  MessageView
} from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'

export type ParticipantRole =
  | 'your_owner'
  | 'other_person'
  | 'you'
  | 'your_owners_bot'
  | 'others_bot'

/** Stands in for a name this computer does not have, so no raw ID is ever read as one. */
export const UNKNOWN_PERSON_NAME = 'Unknown person'
export const UNKNOWN_BOT_NAME = 'Unknown bot'

export type ConversationParticipant = {
  kind: 'person' | 'bot'
  id: AccountId | BotId
  name: string
  role: ParticipantRole
  /** Whose Bot it is. */
  ownerId?: AccountId
}

export type ConversationParticipants = {
  /** Everyone in the conversation now. */
  active: readonly ConversationParticipant[]
  person: (accountId: AccountId) => ConversationParticipant
  bot: (botId: BotId) => ConversationParticipant
  mentioned: (mention: MessageMentionView) => ConversationParticipant
  /** Null for a system message, which nobody said. */
  senderOf: (message: MessageView) => ConversationParticipant | null
}

/** What to call a conversation in a note only the bot's owner reads: a direct one by who is in it. Its
 *  title names nobody, because the title goes into the prompt and onto Items. */
export function conversationNameForOwner(conversation: {
  kind: 'direct' | 'group'
  title: string
  scopeId?: string
  participants?: readonly ConversationParticipant[]
}): string {
  const peer =
    conversation.kind === 'direct'
      ? conversation.participants?.find(({ id }) => id === conversation.scopeId)
      : undefined
  return peer && peer.name !== UNKNOWN_PERSON_NAME ? peer.name : conversation.title
}

export function readConversationParticipants(args: {
  snapshot: ChatSnapshot
  group: GroupConversationView | undefined
  direct: DirectConversationView | undefined
  selfBotId?: BotId
  /** Public display names only. */
  resolveAccountName?: (accountId: AccountId) => string | null
}): ConversationParticipants {
  const { snapshot, group, direct, selfBotId } = args
  const ownerId = snapshot.status === 'ready' ? snapshot.accountId : null
  const botMembers = (group ?? direct)?.botMembers ?? []

  const person = (id: AccountId): ConversationParticipant => ({
    kind: 'person',
    id,
    name:
      group?.members.find((member) => member.accountId === id)?.displayName.trim() ||
      args.resolveAccountName?.(id)?.trim() ||
      UNKNOWN_PERSON_NAME,
    role: id === ownerId ? 'your_owner' : 'other_person'
  })
  // A Bot that has left keeps its name on what it said.
  const bot = (id: BotId): ConversationParticipant => {
    const member = botMembers.find(({ botId }) => botId === id)
    return {
      kind: 'bot',
      id,
      name: member?.displayName.trim() || UNKNOWN_BOT_NAME,
      role:
        id === selfBotId
          ? 'you'
          : member && member.ownerAccountId === ownerId
            ? 'your_owners_bot'
            : 'others_bot',
      ...(member ? { ownerId: member.ownerAccountId } : {})
    }
  }
  const peopleIds = group
    ? group.members.flatMap(({ accountId, membershipState }) =>
        membershipState === 'active' ? [accountId] : []
      )
    : direct && ownerId
      ? [ownerId, direct.peerAccountId]
      : []

  return {
    active: [
      ...peopleIds.map(person),
      ...botMembers.flatMap(({ botId, membershipState }) =>
        membershipState === 'active' ? [bot(botId)] : []
      )
    ],
    person,
    bot,
    mentioned: (mention) =>
      mention.kind === 'bot' ? bot(mention.botId) : person(mention.accountId),
    senderOf: (message) => {
      if (message.senderKind === 'system') {
        return null
      }
      if (message.senderKind !== 'bot') {
        return person(message.senderId)
      }
      return message.senderBotId
        ? bot(message.senderBotId)
        : { kind: 'bot', id: message.senderId, name: UNKNOWN_BOT_NAME, role: 'others_bot' }
    }
  }
}
