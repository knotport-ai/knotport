import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ForwardMessageDialog } from '@/components/forward-message/ForwardMessageDialog'
import type { ForwardMessagePayload } from '@/components/forward-message/forward-message-format'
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
  useConversationMessageState
} from './conversation-message-state-store'
import type { PinnedMessagePreview } from './ConversationPinnedBar'
import { truncateQuoteSnippet, type MessageQuoteReference } from './message-quote-model'
import { ReportMessageDialog, type ReportMessageTarget } from './ReportMessageDialog'
import {
  useConversationMessageDelete,
  type ConversationMessageDeleteScope,
  type DeleteForEveryone
} from './use-conversation-message-delete'

export type ConversationMessageSummary = {
  id: string
  body: string
  authorName: string
  isOwn: boolean
  senderKind?: ForwardedSenderKind
  senderAvatar?: ForwardedAvatarDescriptor | null
  canDiscardOutbox?: boolean
  deleteScope?: ConversationMessageDeleteScope
}

export type ConversationMessageMenuActions = {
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
  const [quotedMessage, setQuotedMessage] = useState<MessageQuoteReference | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  const [reportTarget, setReportTarget] = useState<ReportMessageTarget | null>(null)
  const [batchForwardPayload, setBatchForwardPayload] = useState<ForwardMessagePayload | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const deletedIdSet = useMemo(() => new Set(localState.deletedIds), [localState.deletedIds])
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
        result.push({ id: msg.id, authorName: msg.authorName, body: msg.body })
      }
    }
    return result
  }, [localState.pinnedIds, messageById])

  useEffect(() => {
    setQuotedMessage(null)
    setSelectionMode(false)
    setSelectedIds(new Set())
  }, [scopeKey])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current)
      }
    }
  }, [])

  // Exit selection mode cleanly on Escape.
  useEffect(() => {
    if (!selectionMode) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setSelectionMode(false)
        setSelectedIds(new Set())
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectionMode])

  const jumpToMessage = useCallback(
    (messageId: string) => {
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
      setHighlightedMessageId(messageId)
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current)
      }
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId((current) => (current === messageId ? null : current))
      }, HIGHLIGHT_DURATION_MS)
    },
    [scrollContainerRef]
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
        snippet: truncateQuoteSnippet(msg.body),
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

  const enterSelectMode = useCallback((messageId: string) => {
    setSelectionMode(true)
    setSelectedIds(new Set([messageId]))
  }, [])

  const toggleSelectMessage = useCallback((messageId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(messageId)) {
        next.delete(messageId)
      } else {
        next.add(messageId)
      }
      return next
    })
  }, [])

  const cancelSelectMode = useCallback(() => {
    setSelectionMode(false)
    setSelectedIds(new Set())
  }, [])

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

  const getSelectedOrderedMessages = useCallback((): ConversationMessageSummary[] => {
    const ordered: ConversationMessageSummary[] = []
    for (const msg of messages) {
      if (!deletedIdSet.has(msg.id) && selectedIds.has(msg.id)) {
        ordered.push(msg)
      }
    }
    return ordered
  }, [deletedIdSet, messages, selectedIds])

  const copySelected = useCallback(() => {
    const selected = getSelectedOrderedMessages()
    if (selected.length === 0) {
      return
    }
    const text =
      selected.length === 1
        ? selected[0]!.body
        : selected.map((msg) => `${msg.authorName}: ${msg.body}`).join('\n\n')
    const write = window.api?.ui?.writeClipboardText
    if (typeof write === 'function') {
      void write(text).catch(() => {})
    } else {
      void navigator.clipboard?.writeText(text).catch(() => {})
    }
    toast.success(
      selected.length === 1
        ? t('conversations.selectionBar.copiedOne', 'Copied message')
        : t('conversations.selectionBar.copiedMany', 'Copied {{count}} messages', {
            count: selected.length
          })
    )
    cancelSelectMode()
  }, [cancelSelectMode, getSelectedOrderedMessages, t])

  const forwardSelected = useCallback(() => {
    const selected = getSelectedOrderedMessages()
    if (selected.length === 0) {
      return
    }
    if (selected.length === 1) {
      const only = selected[0]!
      setBatchForwardPayload({
        text: only.body,
        senderName: sharedAuthorName(only),
        sourceLabel,
        senderKind: only.senderKind ?? 'person',
        senderAvatar: only.senderAvatar ?? null
      })
    } else {
      const combinedText = selected
        .map((msg) => `${sharedAuthorName(msg)}: ${msg.body}`)
        .join('\n\n')
      setBatchForwardPayload({
        text: combinedText,
        senderName: null,
        sourceLabel,
        senderKind: 'person',
        senderAvatar: null
      })
    }
    cancelSelectMode()
  }, [cancelSelectMode, getSelectedOrderedMessages, sharedAuthorName, sourceLabel])

  const deleteSelected = useCallback(() => {
    const ids = getSelectedOrderedMessages().map((msg) => msg.id)
    void deleteMessageList(ids)
    cancelSelectMode()
  }, [cancelSelectMode, deleteMessageList, getSelectedOrderedMessages])

  const openReport = useCallback(
    (messageId: string) => {
      const msg = messageById.get(messageId)
      if (!msg || msg.isOwn) {
        return
      }
      setReportTarget({
        messageId: msg.id,
        authorName: msg.authorName,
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
      <ForwardMessageDialog
        open={batchForwardPayload !== null}
        payload={batchForwardPayload}
        onOpenChange={(open) => {
          if (!open) {
            setBatchForwardPayload(null)
          }
        }}
      />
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
    selectionMode,
    selectedIds,
    toggleSelectMessage,
    cancelSelectMode,
    copySelected,
    forwardSelected,
    deleteSelected,
    highlightedMessageId,
    jumpToMessage,
    unpin,
    menuActions,
    dialogs
  }
}
