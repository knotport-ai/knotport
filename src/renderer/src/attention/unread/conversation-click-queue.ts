import type { ConversationNoticeTarget } from '../../../../shared/notifications/notification-settings-types'
import type { ChatSnapshot } from '../../../../shared/conversations/chat-view'
import type { PeopleSnapshot } from '@/components/people/people-view-model'
export function createConversationClickQueue(
  readChat: () => ChatSnapshot,
  readPeople: () => PeopleSnapshot,
  open: (target: ConversationNoticeTarget, chat: ChatSnapshot) => boolean,
  offerSwitch: () => void
) {
  // A direct chat needs both the conversation and its contact. Opening it earlier closes the tab.
  const pending = new Map<string, ConversationNoticeTarget>()
  const flush = (): void => {
    const chat = readChat()
    if (chat.status !== 'ready') {
      return
    }
    const people = readPeople()
    for (const [key, target] of pending) {
      if (target.accountId !== chat.accountId) {
        continue
      }
      const peer = Object.values(chat.conversationsByPeer).find(
        (c) => c?.id === target.conversationId
      )
      if (!peer && !chat.groups?.some((group) => group.id === target.conversationId)) {
        continue
      }
      if (
        peer &&
        (people.kind !== 'ready' ||
          people.accountId !== chat.accountId ||
          !people.contacts.some((person) => person.id === peer.peerAccountId))
      ) {
        continue
      }
      if (open(target, chat)) {
        pending.delete(key)
      }
    }
  }
  let offered = false
  const check = (): void => {
    flush()
    const chat = readChat()
    const mismatch =
      chat.status === 'ready' &&
      [...pending.values()].some((target) => target.accountId !== chat.accountId)
    if (mismatch && !offered) {
      offerSwitch()
    }
    offered = mismatch
  }
  return {
    check,
    enqueue: (target: ConversationNoticeTarget): void => {
      const key = JSON.stringify([target.accountId, target.conversationId, target.threadId])
      pending.delete(key)
      pending.set(key, target)
      if (pending.size > 256) {
        pending.delete(pending.keys().next().value!)
      }
      offered = false
      check()
    }
  }
}
