import { getChatClientStore } from '@/components/people/chat-client-store'
import {
  ClientMessageIdSchema,
  type ChatSnapshot,
  type ConversationId
} from '../../../../shared/conversations/chat-view'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { ForwardTarget } from './forward-message-format'
import { MAX_TARGETS, type forwardUnits } from './message-batch'

export type Recipient = Extract<ForwardTarget, { kind: 'person' | 'unified-group' }>
type Ready = Extract<ChatSnapshot, { status: 'ready' }>
type Units = NonNullable<ReturnType<typeof forwardUnits>>

export function conversationFor(target: Recipient, snapshot: Ready) {
  return target.kind === 'person'
    ? snapshot.conversationsByPeer[target.person.id]
    : snapshot.groups?.find((g) => g.id === target.group.id)
}

export function recentRecipients(targets: Recipient[], snapshot: Ready) {
  const unique = new Map<string, Recipient>()
  for (const target of targets) {
    unique.set(conversationFor(target, snapshot)?.id ?? target.id, target)
  }
  const updated = (target: Recipient) =>
    Date.parse(conversationFor(target, snapshot)?.updatedAt ?? '') || 0
  return [...unique.values()].sort((a, b) => updated(b) - updated(a))
}

// A retry reuses the frozen payload and client IDs, and resumes each chat at its first unaccepted send.
export function createForwardDelivery(targets: Recipient[], units: Units, snapshot: Ready) {
  const pending = recentRecipients(targets, snapshot).map((target) => ({
    target,
    conversationId: conversationFor(target, snapshot)?.id,
    messages: units.map((unit) => ({
      ...unit,
      clientId: ClientMessageIdSchema.parse(createNonSecureContextUuid())
    }))
  }))
  if (!pending.length || pending.length > MAX_TARGETS || !units.length) {
    throw new Error('Invalid batch')
  }
  const store = getChatClientStore()
  const api = store.api
  function writable(target: Recipient, conversationId?: ConversationId) {
    const current = store.getSnapshot()
    if (current.status !== 'ready' || current.accountId !== snapshot.accountId) {
      return false
    }
    const conversation = conversationFor(target, current)
    if (target.kind === 'person') {
      return (
        (!conversationId || !conversation || conversation.id === conversationId) &&
        (!conversation || ('peerActive' in conversation && conversation.peerActive))
      )
    }
    return (
      !!conversation &&
      'kind' in conversation &&
      conversation.kind === 'group' &&
      conversation.closedAt === null &&
      conversation.members.some(
        (m) => m.accountId === snapshot.accountId && m.membershipState === 'active'
      )
    )
  }
  return async () => {
    const failed: string[] = []
    for (const entry of pending) {
      if (!entry.messages.length) {
        continue
      }
      const { target } = entry
      try {
        if (!api || !writable(target, entry.conversationId)) {
          throw new Error('Chat unavailable')
        }
        if (!entry.conversationId && target.kind === 'person') {
          const opened = await api.open({ person: target.person.id })
          if (opened.ok) {
            entry.conversationId = opened.value.id
          }
        }
        const conversationId = entry.conversationId
        if (!conversationId) {
          throw new Error('Chat unavailable')
        }
        while (entry.messages.length) {
          if (!writable(target, conversationId)) {
            break
          }
          const sent = await api.send({ conversationId, ...entry.messages[0], mentions: [] })
          if (!sent.ok) {
            break
          }
          entry.messages.shift()
        }
      } catch {
        // Other recipients can still succeed. The label below identifies this retry.
      }
      if (entry.messages.length) {
        failed.push(target.label)
      }
    }
    return failed
  }
}
