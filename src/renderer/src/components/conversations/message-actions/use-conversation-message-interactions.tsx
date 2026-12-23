import {
  useMessageSelection,
  type SelectionMenu
} from '@/components/forward-message/use-message-selection'
import type { BatchMessage } from '@/components/forward-message/message-batch'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  ForwardedAvatarDescriptor,
  ForwardedSenderKind
} from '@/components/forward-message/forwarded-message-model'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  reportConversationMessage,
  togglePinConversationMessage,
  unpinConversationMessage,
  useConversationMessageState,
  usePendingConversationMessageDeletes
} from './conversation-message-state-store'
import type { PinnedMessagePreview } from './ConversationPinnedBar'
import { truncateQuoteSnippet, type MessageQuoteReference } from './message-quote-model'
import { ReportMessageDialog, type ReportMessageTarget } from './ReportMessageDialog'
import {
  useConversationMessageDelete,
  type ConversationMessageDeleteScope,
  type DeleteForEveryone
} from './use-conversation-message-delete'

export type ConversationMessageSummary = BatchMessage & {
  /** Your own name for the author, for this screen only. `authorName` is the one quotes and forwards send. */
  localAuthorName?: string
  isOwn: boolean
  /** Localized attachment label for a message without a caption. Kept out of `body`, which is copied and forwarded. */
  attachmentText?: string
  senderKind?: ForwardedSenderKind
  senderAvatar?: ForwardedAvatarDescriptor | null
  canDiscardOutbox?: boolean
  deleteScope?: ConversationMessageDeleteScope
}

export type ConversationMessageMenuActions = {
  batch?: SelectionMenu
  onQuoteMessage: (messageId: string) => void
  onOpenDiscussion?: (messageId: string) => void
  onTogglePinMessage: (messageId: string) => void
  isMessagePinned: (messageId: string) => boolean
  onSelectMessage: (messageId: string) => void
  onReportMessage?: (messageId: string) => void
  canReportMessage?: (messageId: string) => boolean
  onDeleteMessage: (messageId: string) => void
  /** 'me' labels Delete as "Delete for me": it hides the message on this device only. */
  deleteScope?: (messageId: string) => ConversationMessageDeleteScope | undefined
}

const HIGHLIGHT_DURATION_MS = 1600

export function useConversationMessageInteractions({
  scopeKey,
  sourceLabel,
  messages,
  scrollContainerRef,
  onRevealMessage,
  onFocusComposer,
  onDiscardOutbox,
  onOpenDiscussion,
  onDeleteForEveryone,
  allowReport = true
}: {
  scopeKey: string
  sourceLabel: string
  messages: readonly ConversationMessageSummary[]
  scrollContainerRef?: React.RefObject<HTMLElement | null>
  onRevealMessage?: (
    messageId: string,
    options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
  ) => void
  onFocusComposer?: () => void
  onDiscardOutbox?: (messageId: string) => void
  onOpenDiscussion?: (message: ConversationMessageSummary) => void
  onDeleteForEveryone?: DeleteForEveryone
  allowReport?: boolean
}) {
  const t = useTranslate()
  // "You" is a local label; quotes and forwards carry the name other people see.
  const ownName = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.displayName?.trim())
  const sharedAuthorName = useCallback(
    (msg: ConversationMessageSummary): string => (msg.isOwn && ownName ? ownName : msg.authorName),
    [ownName]
  )
  const localState = useConversationMessageState(scopeKey)
  const pendingDeletes = usePendingConversationMessageDeletes(scopeKey)
  const [quotedMessage, setQuotedMessage] = useState<MessageQuoteReference | null>(null)
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  const [reportTarget, setReportTarget] = useState<ReportMessageTarget | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const deletedIdSet = useMemo(
    () => new Set([...localState.deletedIds, ...pendingDeletes]),
    [localState.deletedIds, pendingDeletes]
  )
  const pinnedIdSet = useMemo(() => new Set(localState.pinnedIds), [localState.pinnedIds])

  const messageById = useMemo(() => {
    const map = new Map<string, ConversationMessageSummary>()
    for (const msg of messages) {
      if (!deletedIdSet.has(msg.id)) {
        map.set(msg.id, msg)
      }
    }
    return map
  }, [deletedIdSet, messages])

  const pinnedMessages = useMemo<PinnedMessagePreview[]>(() => {
    const result: PinnedMessagePreview[] = []
    for (const id of localState.pinnedIds) {
      const msg = messageById.get(id)
      if (msg) {
        result.push({
          id: msg.id,
          authorName: msg.localAuthorName ?? msg.authorName,
          body: msg.body
        })
      }
    }
    return result
  }, [localState.pinnedIds, messageById])

  useEffect(() => {
    setQuotedMessage(null)
  }, [scopeKey])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current)
      }
    }
  }, [])

  const highlightMessage = useCallback((messageId: string) => {
    setHighlightedMessageId(messageId)
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId((current) => (current === messageId ? null : current))
    }, HIGHLIGHT_DURATION_MS)
  }, [])

  const jumpToMessage = useCallback(
    (messageId: string) => {
      if (onRevealMessage) {
        onRevealMessage(messageId, { align: 'center', highlight: true })
        return
      }
      const container = scrollContainerRef?.current ?? document
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(messageId)
          : messageId.replace(/"/g, '\\"')
      const target = container.querySelector<HTMLElement>(
        `[data-native-chat-message-id="${escaped}"]`
      )
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      highlightMessage(messageId)
    },
    [highlightMessage, onRevealMessage, scrollContainerRef]
  )

  const startQuote = useCallback(
    (messageId: string) => {
      const msg = messageById.get(messageId)
      if (!msg) {
        return
      }
      setQuotedMessage({
        messageId: msg.id,
        authorName: sharedAuthorName(msg),
        snippet: msg.attachmentText || truncateQuoteSnippet(msg.body),
        senderKind: msg.senderKind
      })
      onFocusComposer?.()
    },
    [messageById, onFocusComposer, sharedAuthorName]
  )

  const clearQuote = useCallback(() => {
    setQuotedMessage(null)
  }, [])

  const togglePin = useCallback(
    (messageId: string) => {
      const pinned = togglePinConversationMessage(scopeKey, messageId)
      toast.success(
        pinned
          ? t('conversations.messageMenu.pinnedToast', 'Message pinned')
          : t('conversations.messageMenu.unpinnedToast', 'Message unpinned')
      )
    },
    [scopeKey, t]
  )

  const unpin = useCallback(
    (messageId: string) => {
      unpinConversationMessage(scopeKey, messageId)
      toast.success(t('conversations.messageMenu.unpinnedToast', 'Message unpinned'))
    },
    [scopeKey, t]
  )

  const ordered = useMemo(
    () =>
      [...messageById.values()].map((m) => {
        const nextAuthor = sharedAuthorName(m)
        if (nextAuthor === m.authorName) {
          return m
        }
        const copy: ConversationMessageSummary = {
          id: m.id,
          conversationId: m.conversationId,
          authorName: nextAuthor,
          body: m.body,
          timestamp: m.timestamp,
          encrypted: m.encrypted,
          selectable: m.selectable,
          isOwn: m.isOwn,
          senderKind: m.senderKind,
          senderAvatar: m.senderAvatar,
          canDiscardOutbox: m.canDiscardOutbox,
          deleteScope: m.deleteScope,
          get media() {
            return m.media
          }
        }
        return copy
      }),
    [messageById, sharedAuthorName]
  )
  const batch = useMessageSelection({
    scope: scopeKey,
    source: sourceLabel,
    messages: ordered,
    focus: onFocusComposer,
    root: scrollContainerRef
  })
  const { enter: enterSelectMode } = batch.menu
  const clearRemovedQuote = useCallback((ids: readonly string[]) => {
    setQuotedMessage((prev) => (prev && ids.includes(prev.messageId) ? null : prev))
  }, [])
  const { deleteMessageList, deleteScope } = useConversationMessageDelete({
    scopeKey,
    messageById,
    onDiscardOutbox,
    onDeleteForEveryone,
    onRemoved: clearRemovedQuote
  })

  const deleteSelected = () => {
    void deleteMessageList([...batch.selectedIds])
    batch.cancel()
  }
  const openReport = useCallback(
    (messageId: string) => {
      const msg = messageById.get(messageId)
      if (!msg || msg.isOwn) {
        return
      }
      setReportTarget({
        messageId: msg.id,
        authorName: msg.localAuthorName ?? msg.authorName,
        snippet: truncateQuoteSnippet(msg.body)
      })
    },
    [messageById]
  )

  const canReportMessage = useCallback(
    (messageId: string) => {
      if (!allowReport) {
        return false
      }
      const msg = messageById.get(messageId)
      return Boolean(msg && !msg.isOwn)
    },
    [allowReport, messageById]
  )

  const menuActions = useMemo<ConversationMessageMenuActions>(
    () => ({
      onQuoteMessage: startQuote,
      ...(onOpenDiscussion
        ? {
            onOpenDiscussion: (messageId: string) => {
              const msg = messageById.get(messageId)
              if (msg) {
                onOpenDiscussion(msg)
              }
            }
          }
        : {}),
      onTogglePinMessage: togglePin,
      isMessagePinned: (messageId: string) => pinnedIdSet.has(messageId),
      onSelectMessage: enterSelectMode,
      batch: batch.menu,
      ...(allowReport
        ? {
            onReportMessage: openReport,
            canReportMessage
          }
        : {}),
      onDeleteMessage: (messageId: string) => void deleteMessageList([messageId]),
      deleteScope
    }),
    [
      allowReport,
      canReportMessage,
      deleteMessageList,
      deleteScope,
      enterSelectMode,
      batch.menu,
      messageById,
      onOpenDiscussion,
      openReport,
      pinnedIdSet,
      startQuote,
      togglePin
    ]
  )

  const dialogs = (
    <>
      <ReportMessageDialog
        target={reportTarget}
        onOpenChange={(open) => {
          if (!open) {
            setReportTarget(null)
          }
        }}
        onSubmit={({ messageId }) => {
          reportConversationMessage(scopeKey, messageId)
          toast.success(t('conversations.reportDialog.reportedToast', 'Message reported'))
        }}
      />
      {batch.dialog}
    </>
  )

  return {
    deletedIdSet,
    pinnedIdSet,
    pinnedMessages,
    quotedMessage,
    setQuotedMessage,
    startQuote,
    clearQuote,
    selectionMode: batch.mode,
    selectedIds: batch.selectedIds,
    toggleSelectMessage: batch.toggle,
    cancelSelectMode: batch.cancel,
    copySelected: batch.copy,
    forwardSelected: batch.forward,
    selectionBar: {
      selectedCount: batch.selectedIds.size,
      onClear: batch.clear,
      onCancel: batch.cancel,
      onCopy: batch.copy,
      onForward: batch.forward,
      onHandoff: batch.handoff,
      shareable: batch.shareable,
      onDelete: deleteSelected
    },
    deleteSelected,
    highlightedMessageId,
    highlightMessage,
    jumpToMessage,
    unpin,
    menuActions,
    dialogs
  }
}
