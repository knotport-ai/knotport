// The contacts client's snapshot as the People views draw it, and its refusals as sentences. Presence is
// claimed only from a fresh answer of a service that is reachable, and a face never comes from a name.
import { getIntlLocale, translate } from '@/i18n/i18n'
import {
  isBotInviteRequestMessage,
  type ChatSnapshot,
  type DirectConversationView
} from '../../../../shared/conversations/chat-view'
import { chatAttachmentPreviews } from '../../../../shared/conversations/chat-attachment-preview'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import type {
  AccountId,
  ContactRequest,
  PeopleError,
  PeopleSnapshot as ClientSnapshot,
  Person,
  Presence as ClientPresence
} from '../../../../shared/conversations/people'
import { attachmentPreviewText } from '../conversations/attachment-preview-text'
import type {
  ContactLastMessageView,
  ContactRequestView,
  FoundPerson,
  PeopleSnapshot,
  PersonFace,
  PersonView,
  Presence
} from './people-view-model'

const OFF: PeopleSnapshot = { kind: 'off' }

function faceOf(person: Person): PersonFace {
  if (person.avatar.source === 'generated') {
    return { kind: 'generated', seed: person.avatar.seed }
  }
  // The service stores no pictures yet; a legacy inline picture still shows, else the account's face.
  return person.avatar.uploadedAsset.startsWith('data:image/')
    ? { kind: 'picture', src: person.avatar.uploadedAsset }
    : { kind: 'generated', seed: person.id }
}

export function personViewOf(person: Person): PersonView {
  return {
    id: person.id,
    name: person.name,
    handle: person.knotportId ? `@${person.knotportId}` : null,
    face: faceOf(person)
  }
}

function presenceOf(presence: ClientPresence | undefined): Presence {
  if (!presence) {
    return { kind: 'unknown' }
  }
  if (presence.status === 'online') {
    return { kind: 'online' }
  }
  const seen = presence.lastSeenAt ? Date.parse(presence.lastSeenAt) : Number.NaN
  return { kind: 'offline', lastSeenAt: Number.isFinite(seen) ? seen : null }
}

function requestViewOf(request: ContactRequest): ContactRequestView {
  const sent = Date.parse(request.sentAt)
  return {
    id: request.id,
    direction: request.direction,
    person: personViewOf(request.person),
    note: request.note,
    sentAt: Number.isFinite(sent) ? sent : 0
  }
}

function lastMessageOf(
  conv: DirectConversationView | undefined,
  myAccountId: AccountId
): ContactLastMessageView | null {
  if (!conv?.lastMessage || isBotInviteRequestMessage(conv.lastMessage)) {
    return null
  }
  const parsedTime = Date.parse(conv.lastMessage.createdAt)
  const caption = formatPlainTextPreview(conv.lastMessage.body)
  const attachments = caption ? [] : chatAttachmentPreviews(conv.lastMessage.metadata)
  return {
    sender: conv.lastMessage.senderId === myAccountId ? 'me' : 'peer',
    text: caption || attachmentPreviewText(attachments, translate),
    ...(attachments.length > 0 ? { attachments } : {}),
    createdAt: Number.isFinite(parsedTime) ? parsedTime : null,
    state: conv.lastMessage.state
  }
}

export function peopleViewOf(snapshot: ClientSnapshot, chat?: ChatSnapshot): PeopleSnapshot {
  if (snapshot.status === 'off') {
    return OFF
  }
  const chatReady =
    chat?.status === 'ready' &&
    chat.accountId === (snapshot.status === 'ready' ? snapshot.me.id : '')
      ? chat
      : null
  const reachable = snapshot.reachable && (chatReady ? chatReady.reachable : true)
  const connection = reachable ? 'connected' : 'disconnected'
  if (snapshot.status === 'loading') {
    return {
      kind: 'loading',
      connection: snapshot.reachable ? 'connecting' : 'disconnected',
      ...(snapshot.devicePendingReview ? { devicePendingReview: true } : {})
    }
  }
  // An unreachable service's last answer may be stale, so nobody is shown online then.
  const presence = reachable ? snapshot.presence : null
  return {
    kind: 'ready',
    connection,
    ...(snapshot.devicePendingReview ? { devicePendingReview: true } : {}),
    accountId: snapshot.me.id,
    myName: snapshot.me.name,
    myHandle: snapshot.me.knotportId ? `@${snapshot.me.knotportId}` : null,
    contacts: snapshot.contacts.map(({ person, since }) => {
      const conv = chatReady?.conversationsByPeer[person.id]
      const parsedConnectedAt = Date.parse(since)
      const localNote = snapshot.contactNotes?.[person.id]
      const remark = localNote?.remark?.trim() || null
      const note = localNote?.note?.trim() || null
      return {
        ...personViewOf(person),
        presence: presenceOf(presence?.[person.id]),
        ...(person.about ? { description: person.about } : {}),
        ...(remark ? { remark } : {}),
        ...(note ? { note } : {}),
        ...(Number.isFinite(parsedConnectedAt) ? { connectedAt: parsedConnectedAt } : {}),
        agentsAllowed: snapshot.agentAccess[person.id] ?? true,
        cardAllowed: snapshot.cardAccess?.[person.id] ?? true,
        ...(conv
          ? {
              conversation: {
                id: conv.id,
                unreadCount: conv.unreadCount,
                ...(conv.mutedUntil ? { mutedUntil: conv.mutedUntil } : {})
              }
            }
          : {}),
        lastMessage: lastMessageOf(conv, snapshot.me.id)
      }
    }),
    incoming: snapshot.requests.filter((r) => r.direction === 'incoming').map(requestViewOf),
    outgoing: snapshot.requests.filter((r) => r.direction === 'outgoing').map(requestViewOf)
  }
}

/** How someone a Knotport ID found stands to me in the latest snapshot. */
export function relationOf(person: AccountId, snapshot: ClientSnapshot): FoundPerson['relation'] {
  if (snapshot.status !== 'ready') {
    return 'none'
  }
  if (snapshot.me.id === person) {
    return 'self'
  }
  if (snapshot.contacts.some((contact) => contact.person.id === person)) {
    return 'contact'
  }
  const asked = snapshot.requests.some(
    (request) => request.direction === 'outgoing' && request.person.id === person
  )
  return asked ? 'requested' : 'none'
}

export type PeopleAction = 'find' | 'send' | 'accept' | 'reject' | 'agents' | 'remove'

/** A refusal or failure as the person reads it. */
export function peopleErrorSentence(error: PeopleError, action: PeopleAction): string {
  switch (error.kind) {
    case 'off':
      return translate('people.error.off', 'Sign in to Knotport to do this.')
    case 'unreachable':
      return translate(
        'people.error.unreachable',
        'Knotport can’t reach the sync service. Try again.'
      )
    case 'rate-limited': {
      const when = new Intl.RelativeTimeFormat(getIntlLocale(), { numeric: 'always' }).format(
        error.retryAfterSeconds,
        'second'
      )
      return translate('people.error.rateLimited', 'Too many tries. Try again {{when}}.', { when })
    }
    case 'not-found':
      return action === 'accept' || action === 'reject'
        ? translate('people.error.requestGone', 'This request is no longer waiting.')
        : action === 'agents' || action === 'remove'
          ? translate('people.error.notContact', 'This person is no longer a contact.')
          : translate('people.add.notFound', 'No one has that Knotport ID.')
    case 'refused':
      if (error.reason === 'self') {
        return translate('people.error.self', 'That’s your own Knotport ID.')
      }
      if (error.reason === 'you-blocked') {
        return translate(
          'people.error.youBlocked',
          'You blocked this person, so you can’t add them.'
        )
      }
      return action === 'send'
        ? translate('people.error.unavailable', 'This person isn’t taking contact requests.')
        : translate('people.error.cantAccept', 'This request can no longer be accepted.')
  }
}
