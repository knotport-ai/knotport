// Writes who is in a conversation, and who said what to whom, into a turn's prompt. Every name is data:
// people pick their own, so none may open a tag, start a line or expand a file reference.
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import type { BurstHistoryMetadata } from '../../../shared/conversations/burst-group'
import {
  UNKNOWN_PERSON_NAME,
  type ConversationParticipant,
  type ParticipantRole
} from './conversation-participants'

/** The message an entry answers. Without an author, that message could not be found here. */
export type SharedConversationHistoryReply = {
  messageId: string
  sequence: number | null
  author: ConversationParticipant | null
  authorKind: 'person' | 'bot' | null
  snippet: string
}

export type SharedConversationHistoryEntry = {
  sequence: number | null
  senderKind: 'person' | 'bot' | 'system'
  senderName: string
  senderId: string
  senderRole?: ParticipantRole
  /** Whom the message mentions. */
  addressedTo?: readonly ConversationParticipant[]
  inReplyTo?: SharedConversationHistoryReply
  body: string
  createdAt: string
  /** Set when this entry stands for several short messages sent in a row. */
  burst?: BurstHistoryMetadata
}

const NAME_MAX = 200
const PARTICIPANTS_MAX = 60

/** A name for an identity field: one line, and no tag. */
export function publicNameLine(name: string): string {
  return name.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/</g, '\\u003c')
}

/** The server names the requester even while this computer has no name for them. */
export function nameRequester(
  participant: ConversationParticipant,
  identity: AgentRunFrozenIdentity
): ConversationParticipant {
  const known = identity.requester_display_name.trim()
  return known &&
    participant.name === UNKNOWN_PERSON_NAME &&
    participant.id === identity.requester_account_id
    ? { ...participant, name: known }
    : participant
}

export function nameRequesterInHistory(
  entry: SharedConversationHistoryEntry,
  identity: AgentRunFrozenIdentity
): SharedConversationHistoryEntry {
  const known = identity.requester_display_name.trim()
  const author = entry.inReplyTo?.author
  return {
    ...entry,
    ...(known &&
    entry.senderName === UNKNOWN_PERSON_NAME &&
    entry.senderId === identity.requester_account_id
      ? { senderName: known }
      : {}),
    ...(entry.addressedTo
      ? { addressedTo: entry.addressedTo.map((target) => nameRequester(target, identity)) }
      : {}),
    ...(entry.inReplyTo && author
      ? { inReplyTo: { ...entry.inReplyTo, author: nameRequester(author, identity) } }
      : {})
  }
}

/** One history entry as the quoted data a model reads. `clean` applies the turn's policy to free text. */
export function historyEntryAsData(
  entry: SharedConversationHistoryEntry,
  clean: (text: string) => string
): Record<string, unknown> {
  const nameOf = (name: string): string => clean(name.slice(0, NAME_MAX))
  const { addressedTo, inReplyTo } = entry
  return {
    sequence: entry.sequence,
    sender_kind: entry.senderKind,
    sender_name: nameOf(entry.senderName),
    ...(entry.senderRole ? { sender_role: entry.senderRole } : {}),
    sender_id: entry.senderId,
    created_at: entry.createdAt,
    ...(addressedTo?.length
      ? {
          addressed_to: addressedTo.map(({ name, kind, role }) => ({
            name: nameOf(name),
            kind,
            role
          }))
        }
      : {}),
    ...(inReplyTo
      ? {
          in_reply_to: {
            sequence: inReplyTo.sequence,
            message_id: inReplyTo.messageId,
            author_name: inReplyTo.author ? nameOf(inReplyTo.author.name) : null,
            author_kind: inReplyTo.authorKind,
            ...(inReplyTo.author ? { author_role: inReplyTo.author.role } : {}),
            snippet: clean(inReplyTo.snippet)
          }
        }
      : {}),
    text: clean(entry.body),
    ...(entry.burst ? { burst: entry.burst } : {})
  }
}

/** In a large group, the owner, the Bot itself and whoever is speaking come before everyone else. */
function mostRelevant(
  participants: readonly ConversationParticipant[],
  speakerIds: ReadonlySet<string>
): readonly ConversationParticipant[] {
  if (participants.length <= PARTICIPANTS_MAX) {
    return participants
  }
  const rank = ({ id, role }: ConversationParticipant): number =>
    role === 'you' || role === 'your_owner' ? 0 : speakerIds.has(id) ? 1 : 2
  return participants.toSorted((a, b) => rank(a) - rank(b)).slice(0, PARTICIPANTS_MAX)
}

export function formatConversationParticipants(
  participants: readonly ConversationParticipant[],
  speakerIds: ReadonlySet<string>,
  clean: (text: string) => string
): string | null {
  if (participants.length === 0) {
    return null
  }
  const listed = mostRelevant(participants, speakerIds)
  const nameById = new Map<string, string>(participants.map(({ id, name }) => [id, name]))
  const nameOf = (name: string): string => clean(name.slice(0, NAME_MAX))
  return [
    '<conversation_participants>',
    'Who is in this conversation, under their public names. In the history below, sender_role, addressed_to and in_reply_to say who spoke to whom.',
    ...listed.map(({ kind, id, name, role, ownerId }) => {
      const owner = ownerId ? nameById.get(ownerId) : undefined
      return `- ${JSON.stringify({
        name: nameOf(name),
        kind,
        role,
        id,
        ...(owner ? { owner: nameOf(owner) } : {})
      }).replace(/</g, '\\u003c')}`
    }),
    ...(participants.length > listed.length
      ? [`- and ${participants.length - listed.length} more`]
      : []),
    '</conversation_participants>'
  ].join('\n')
}
