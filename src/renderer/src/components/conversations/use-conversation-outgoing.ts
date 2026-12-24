import { useCallback, useMemo, useRef, useState } from 'react'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type ClientMessageId,
  type ConversationId,
  type LocalChatDocument,
  type MessageMentionView,
  type MessageView,
  type RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { hasMessageAttachments } from '../../../../shared/conversations/chat-attachments'

export type ConversationSendPreparation = {
  documents: readonly LocalChatDocument[]
  publish: () => Promise<Record<string, unknown> | undefined | null>
}

export type ConversationSend = (
  text: string,
  mentions?: MessageMentionView[],
  metadata?: Record<string, unknown>,
  preparation?: ConversationSendPreparation
) => Promise<boolean>

type Outgoing = { message: MessageView; post: () => Promise<MessageView | null> }

/** The renderer owns each message until the host's outbox or history names its client ID. */
export function useConversationOutgoing({
  accountId,
  conversationId,
  messages,
  post,
  onRecorded,
  retryRecorded,
  discardRecorded
}: {
  accountId: AccountId
  conversationId: ConversationId | null
  messages: readonly MessageView[]
  post: (
    id: ClientMessageId,
    text: string,
    mentions?: MessageMentionView[],
    metadata?: Record<string, unknown>
  ) => Promise<MessageView | null>
  onRecorded: (message: MessageView) => void
  retryRecorded: RetryUnsentMessage
  discardRecorded: (id: ClientMessageId) => void
}) {
  const [outgoing, setOutgoing] = useState<readonly Outgoing[]>([])
  const running = useRef(new Set<ClientMessageId>())
  const merged = useMemo(() => {
    if (!outgoing.length) {
      return messages
    }
    const known = new Set(messages.map(({ clientId }) => clientId))
    return [
      ...messages,
      ...outgoing.flatMap(({ message }) => (known.has(message.clientId) ? [] : [message]))
    ]
  }, [messages, outgoing])
  const remove = useCallback((id: ClientMessageId) => {
    setOutgoing((entries) => entries.filter(({ message }) => message.clientId !== id))
  }, [])
  const run = useCallback(
    async (entry: Outgoing): Promise<boolean> => {
      const id = entry.message.clientId
      if (running.current.has(id)) {
        return false
      }
      running.current.add(id)
      setOutgoing((entries) => [...entries.filter(({ message }) => message.clientId !== id), entry])
      try {
        const recorded = await entry.post()
        if (recorded) {
          onRecorded(recorded)
          remove(id)
          return true
        }
      } catch {
        // An interrupted IPC leaves the same client ID available for retry.
      } finally {
        running.current.delete(id)
      }
      setOutgoing((entries) =>
        entries.map((candidate) =>
          candidate.message.clientId === id
            ? {
                ...candidate,
                message: { ...candidate.message, state: 'failed', failureReason: 'rejected' }
              }
            : candidate
        )
      )
      return false
    },
    [onRecorded, remove]
  )

  const send = useCallback<ConversationSend>(
    (text, mentions, metadata, preparation) => {
      const body = text.trim()
      if (!body && !hasMessageAttachments(metadata) && !preparation?.documents.length) {
        return Promise.resolve(false)
      }
      const id = ClientMessageIdSchema.parse(createNonSecureContextUuid())
      return run({
        message: {
          clientId: id,
          conversationId: conversationId ?? ConversationIdSchema.parse(id),
          serverId: null,
          serverSeq: null,
          senderId: accountId,
          senderKind: 'person',
          body,
          mentions,
          metadata,
          createdAt: new Date().toISOString(),
          state: 'sending',
          failureReason: null,
          localDocuments: preparation?.documents
        },
        post: async () => {
          const ready = preparation ? await preparation.publish() : metadata
          return ready === null ? null : post(id, body, mentions, ready)
        }
      })
    },
    [accountId, conversationId, post, run]
  )

  const retry: RetryUnsentMessage = (id, withoutBotIds) => {
    const entry = outgoing.find(({ message }) => message.clientId === id)
    if (entry && !messages.some(({ clientId }) => clientId === id)) {
      void run({ ...entry, message: { ...entry.message, state: 'sending', failureReason: null } })
    } else {
      retryRecorded(id, withoutBotIds)
    }
  }
  const discard = (id: ClientMessageId) => {
    if (
      !outgoing.some(({ message }) => message.clientId === id) ||
      messages.some(({ clientId }) => clientId === id)
    ) {
      discardRecorded(id)
    }
    remove(id)
  }
  return { messages: merged, send, retry, discard }
}
