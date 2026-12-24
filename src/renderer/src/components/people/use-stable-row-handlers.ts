// Stable handlers for transcript rows, so memoized rows skip re-rendering when a parent passes fresh
// inline handlers, while every call still reaches the latest one.
import { useLayoutEffect, useMemo, useRef } from 'react'
import type {
  ClientMessageId,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'

export type TranscriptRowHandlers = {
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onRetry: RetryUnsentMessage
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply?: (message: MessageView) => void
}

export function useStableRowHandlers(handlers: TranscriptRowHandlers): TranscriptRowHandlers {
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })
  // A handler that comes or goes changes what a row shows, so presence is part of the identity.
  const hasToggleSelect = handlers.onToggleSelect !== undefined
  const hasJumpToMessage = handlers.onJumpToMessage !== undefined
  const hasOpenDiscussion = handlers.onOpenDiscussionThread !== undefined
  const hasEdit = handlers.onEdit !== undefined
  const hasReply = handlers.onReply !== undefined
  return useMemo(
    () => ({
      onToggleSelect: hasToggleSelect
        ? (messageId: string, shift?: boolean) => latest.current.onToggleSelect?.(messageId, shift)
        : undefined,
      onJumpToMessage: hasJumpToMessage
        ? (messageId: string) => latest.current.onJumpToMessage?.(messageId)
        : undefined,
      onOpenDiscussionThread: hasOpenDiscussion
        ? (threadId: string) => latest.current.onOpenDiscussionThread?.(threadId)
        : undefined,
      onRetry: (clientId, withoutBotIds) => latest.current.onRetry(clientId, withoutBotIds),
      onEdit: hasEdit ? (message: MessageView) => latest.current.onEdit?.(message) : undefined,
      onDiscard: (clientId: ClientMessageId) => latest.current.onDiscard(clientId),
      onReply: hasReply ? (message: MessageView) => latest.current.onReply?.(message) : undefined
    }),
    [hasToggleSelect, hasJumpToMessage, hasOpenDiscussion, hasEdit, hasReply]
  )
}
