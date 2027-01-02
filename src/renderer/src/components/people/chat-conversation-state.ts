// Pure presentation and message-merge helpers for `ChatClientStore`.
import { translate } from '@/i18n/i18n'
import type {
  ChatError,
  ClientMessageId,
  DirectConversationView,
  MessageDeliveryState,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  interleaveUnsentBySendTime,
  messagePlace
} from '../../../../shared/conversations/message-send-order'

export function chatErrorSentence(error: ChatError): string {
  switch (error.kind) {
    case 'off':
      return translate('people.error.off', 'Sign in to Knotport to do this.')
    case 'unreachable':
      return translate(
        'people.error.unreachable',
        'Knotport can’t reach the sync service. Try again.'
      )
    case 'not-found':
      return translate('people.error.notContact', 'This person is no longer a contact.')
    case 'rate-limited':
      return translate('people.chat.rateLimited', 'Sending too fast. Try again in a moment.')
    case 'refused':
      if (error.reason === 'blocked') {
        return translate('people.chat.blocked', 'You can’t message this person.')
      }
      if (error.reason === 'peer-unavailable') {
        return translate(
          'people.chat.peerUnavailable',
          'This person is no longer available to message.'
        )
      }
      if (error.reason === 'too-large') {
        return translate('people.chat.tooLarge', 'This message is too long to send.')
      }
      if (error.reason === 'device-pending-review') {
        return translate(
          'people.chat.devicePendingReviewContinue',
          'This device is pending review. Confirm it in Account Settings to continue.'
        )
      }
      if (error.reason === 'bot-ownership-forbidden') {
        return translate(
          'people.chat.botOwnershipForbidden',
          'This bot belongs to another account. Choose a bot owned by this account.'
        )
      }
      if (error.reason === 'bot-host-unavailable') {
        return translate(
          'people.chat.botHostUnavailable',
          'This bot is unavailable. Ask its owner to check the computer that hosts it.'
        )
      }
      if (error.reason === 'bot-not-registered') {
        return translate(
          'people.chat.botNotRegistered',
          'This bot hasn’t synced yet. Try again after it connects.'
        )
      }
      if (error.reason === 'forbidden') {
        return translate(
          'people.chat.forbidden',
          'You don’t have permission to send messages here.'
        )
      }
      if (error.reason === 'not-contact') {
        return translate(
          'people.chat.notAcceptedContact',
          'Add this person as a contact before messaging them.'
        )
      }
      return translate('people.chat.sendRefused', 'Could not send this message.')
  }
}

/** Keyed by place, so archived messages keep theirs below the chat's own. */
export function mergeOlderMessages(
  older: ReadonlyMap<number, MessageView>,
  messages: readonly MessageView[]
): ReadonlyMap<number, MessageView> {
  const next = new Map(older)
  for (const msg of messages) {
    const place = messagePlace(msg)
    if (place !== null) {
      next.set(place, msg)
    }
  }
  return next
}

/** Each message once, in order: what the service has by place, and what is still unsent by send time. */
export function mergeConversationMessages(
  olderByPlace: ReadonlyMap<number, MessageView>,
  tailMessages: readonly MessageView[],
  recentMessages: readonly MessageView[]
): MessageView[] {
  const byPlace = new Map<number, MessageView>(olderByPlace)
  const places = new Map<ClientMessageId, number>()
  for (const [place, msg] of olderByPlace) {
    places.set(msg.clientId, place)
  }
  const settle = (msg: MessageView, place: number): void => {
    const previous = byPlace.get(place)
    const known = places.get(msg.clientId)
    // A message that reached this chat leaves the archive, and a late answer never puts it back there.
    if (
      (previous?.version && previous.version >= (msg.version ?? 0)) ||
      (known !== undefined && known > place)
    ) {
      return
    }
    if (known !== undefined && known !== place) {
      byPlace.delete(known)
    }
    byPlace.set(place, msg)
    places.set(msg.clientId, place)
  }
  const pending: MessageView[] = []
  for (const msg of tailMessages) {
    const place = messagePlace(msg)
    if (place === null) {
      pending.push(msg)
    } else {
      settle(msg, place)
    }
  }
  for (const msg of recentMessages) {
    const place = messagePlace(msg)
    if (place !== null) {
      settle(msg, place)
    }
  }
  const sorted = [...byPlace].sort(([a], [b]) => a - b).map(([, msg]) => msg)
  return interleaveUnsentBySendTime(
    sorted,
    pending.filter((msg) => !places.has(msg.clientId))
  )
}

export function deriveLiveServerState(
  msg: MessageView,
  conv: DirectConversationView | null,
  myAccountId: AccountId
): MessageDeliveryState {
  if (msg.serverSeq === null || !conv) {
    return msg.state
  }
  if (msg.senderId !== myAccountId) {
    return msg.serverSeq <= conv.readSequence ? 'read' : 'delivered'
  }
  const peerRead = Math.max(conv.peerReadSequence, conv.readOutboxSequence)
  return msg.serverSeq <= peerRead
    ? 'read'
    : msg.serverSeq <= conv.peerDeliveredSequence
      ? 'delivered'
      : 'sent'
}

const liveStateViews = new WeakMap<MessageView, MessageView>()

// Same object for the same message and receipt state, so unchanged rows keep their identity.
export function withLiveState(
  msg: MessageView,
  conversation: DirectConversationView | null,
  accountId: AccountId
): MessageView {
  const state =
    msg.serverSeq === null ? msg.state : deriveLiveServerState(msg, conversation, accountId)
  if (state === msg.state) {
    return msg
  }
  const cached = liveStateViews.get(msg)
  if (cached?.state === state) {
    return cached
  }
  const view = { ...msg, state }
  liveStateViews.set(msg, view)
  return view
}
