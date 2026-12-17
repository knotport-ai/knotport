// Renderer hook for a 1:1 People direct conversation: subscribes to `CHAT_CHANGED`, lazily opens
// the conversation, pages message history, dispatches durable sends/retries/discards, and advances
// the monotonic `read` cursor while the pane is visible in a focused window.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BotDirectoryView } from '../../../../shared/conversations/bot-host-wire'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { hasMessageAttachments } from '../../../../shared/conversations/chat-attachments'
import {
  ClientMessageIdSchema,
  type BotId,
  type BotMentionableByView,
  type ClientMessageId,
  type ConversationId,
  type DirectConversationView,
  type MessageMentionView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  chatErrorSentence,
  getChatClientStore,
  mergeConversationMessages
} from './chat-client-store'
import { withLiveState } from './chat-conversation-state'
import { shareStructure } from './chat-snapshot-sharing'
import { useChatStoreSelection } from './use-chat-store-selection'
import { useWindowForegroundFocused } from './use-window-foreground-focused'

const EMPTY_MESSAGES: readonly MessageView[] = []
const NO_REGISTERED_BOTS: readonly BotId[] = []
export type DirectChatState = {
  conversation: DirectConversationView | null
  messages: readonly MessageView[]
  reachable: boolean
  registeredLocalBotIds: readonly BotId[]
  botDirectorySync: BotDirectoryView['syncState']
  botDirectoryFailure: BotDirectoryView['failure']
  refreshBotDirectory: (manual: boolean) => Promise<boolean>
  botDirectoryOff: boolean
  botDirectoryBlock: BotDirectoryView['blockedBy']
  previewEnrollment?: BotDirectoryView['previewEnrollment']
  loadingInitial: boolean
  loadingEarlier: boolean
  hasMore: boolean
  error: string | null
  send: (
    text: string,
    mentions?: readonly MessageMentionView[],
    metadata?: Record<string, unknown>
  ) => Promise<boolean>
  inviteOwnBot: (botId: BotId, mentionableBy: BotMentionableByView) => Promise<boolean>
  retry: (clientId: ClientMessageId) => void
  discard: (clientId: ClientMessageId) => void
  loadEarlier: () => void
}

export function useDirectChat(accountId: AccountId, personId: AccountId): DirectChatState {
  const store = getChatClientStore()
  const { ready, summary, botDirectory, reachable } = useChatStoreSelection((snapshot) => {
    const mine = snapshot.status === 'ready' && snapshot.accountId === accountId
    return {
      ready: snapshot.status === 'ready',
      summary: mine ? (snapshot.conversationsByPeer[personId] ?? null) : null,
      botDirectory: mine ? (snapshot.botDirectory ?? null) : null,
      reachable: snapshot.status === 'ready' ? snapshot.reachable : true
    }
  })
  const windowFocused = useWindowForegroundFocused()

  const refreshBotDirectory = useCallback(
    (manual: boolean) => store.refreshBotDirectory(accountId, manual),
    [store, accountId]
  )
  const initialCached = summary ? store.getCachedHistory(summary.id) : null
  const [openedConv, setOpenedConv] = useState<DirectConversationView | null>(
    () => initialCached?.conversation ?? null
  )
  const [olderBySeq, setOlderBySeq] = useState<ReadonlyMap<number, MessageView>>(() => new Map())
  const [tailMessages, setTailMessages] = useState<readonly MessageView[]>(
    () => initialCached?.messages ?? EMPTY_MESSAGES
  )
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | null>(
    () => initialCached?.nextBeforeSequence ?? null
  )
  const [hasMore, setHasMore] = useState(() => initialCached?.hasMore ?? false)
  const [loadingInitial, setLoadingInitial] = useState(() => initialCached === null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loadingEarlierRef = useRef(false)
  const hasLoadedOlderRef = useRef(false)

  const conversation = summary ?? openedConv
  const conversationId: ConversationId | null = conversation?.id ?? null
  const readyConvId = ready ? conversationId : null
  const { convRevision, recentMessages } = useChatStoreSelection((_snapshot, chatStore) => ({
    convRevision: readyConvId ? chatStore.getConversationRevision(readyConvId) : 0,
    recentMessages: readyConvId ? chatStore.getRecentMessages(readyConvId) : EMPTY_MESSAGES
  }))

  useEffect(() => {
    hasLoadedOlderRef.current = false
  }, [conversationId])

  const failInitial = (msg: string): void => {
    setError(msg)
    setLoadingInitial(false)
  }

  useEffect(() => {
    const api = store.api
    if (!api || conversationId) {
      return
    }
    let cancelled = false
    setLoadingInitial(true)
    void api.open({ person: personId, expectedAccountId: accountId }).then(
      (res) => {
        if (cancelled) {
          return
        }
        if (res.ok) {
          setOpenedConv(res.value)
          setError(null)
        } else {
          failInitial(chatErrorSentence(res.error))
        }
      },
      () => !cancelled && failInitial(chatErrorSentence({ kind: 'unreachable' }))
    )
    return () => {
      cancelled = true
    }
  }, [store.api, accountId, conversationId, personId, reachable])

  useEffect(() => {
    const api = store.api
    if (!api || !conversationId) {
      return
    }
    let cancelled = false
    void store.fetchHistory(conversationId).then(
      (res) => {
        if (cancelled) {
          return
        }
        if (!res.ok) {
          failInitial(chatErrorSentence(res.error))
          return
        }
        setLoadingInitial(false)
        setError(null)
        setOpenedConv((prev) => shareStructure(prev, res.value.conversation))
        setTailMessages((prev) => shareStructure(prev, res.value.messages))
        store.setCachedHistory(conversationId, res.value)
        if (!hasLoadedOlderRef.current) {
          setHasMore(res.value.hasMore)
          setNextBeforeSeq(res.value.nextBeforeSequence)
        }
      },
      () => !cancelled && failInitial(chatErrorSentence({ kind: 'unreachable' }))
    )
    return () => {
      cancelled = true
    }
  }, [store, conversationId, convRevision])

  const unreadCount = conversation?.unreadCount ?? 0
  const latestSequence = conversation?.latestSequence ?? 0
  const readSequence = conversation?.readSequence ?? 0

  useEffect(() => {
    const api = store.api
    if (
      !api ||
      !conversationId ||
      !windowFocused ||
      unreadCount <= 0 ||
      latestSequence <= readSequence
    ) {
      return
    }
    const timer = setTimeout(
      () => void api.markRead({ conversationId, sequence: latestSequence }),
      120
    )
    return () => clearTimeout(timer)
  }, [store.api, conversationId, windowFocused, unreadCount, latestSequence, readSequence])

  const messages = useMemo(
    () =>
      mergeConversationMessages(olderBySeq, tailMessages, recentMessages).map((msg) =>
        withLiveState(msg, conversation, accountId)
      ),
    [olderBySeq, tailMessages, recentMessages, conversation, accountId]
  )

  const loadEarlier = useCallback(() => {
    const api = store.api
    if (
      !api ||
      !conversationId ||
      !hasMore ||
      nextBeforeSeq === null ||
      loadingEarlierRef.current
    ) {
      return
    }
    loadingEarlierRef.current = true
    setLoadingEarlier(true)
    void api
      .history({ conversationId, beforeSequence: nextBeforeSeq })
      .then((res) => {
        if (!res.ok) {
          setError(chatErrorSentence(res.error))
          return
        }
        hasLoadedOlderRef.current = true
        setOlderBySeq((prev) => {
          const next = new Map(prev)
          for (const msg of res.value.messages) {
            if (msg.serverSeq !== null) {
              next.set(msg.serverSeq, msg)
            }
          }
          return next
        })
        setHasMore(res.value.hasMore)
        setNextBeforeSeq(res.value.nextBeforeSequence)
      })
      .finally(() => {
        loadingEarlierRef.current = false
        setLoadingEarlier(false)
      })
  }, [store.api, conversationId, hasMore, nextBeforeSeq])

  const ensureConversationId = useCallback(async (): Promise<ConversationId | null> => {
    if (conversationId) {
      return conversationId
    }
    const opened = await store.api?.open({ person: personId, expectedAccountId: accountId })
    if (!opened || !opened.ok) {
      if (opened) {
        setError(chatErrorSentence(opened.error))
      }
      return null
    }
    setOpenedConv(opened.value)
    return opened.value.id
  }, [store.api, accountId, conversationId, personId])

  const send = useCallback(
    async (
      text: string,
      mentions?: readonly MessageMentionView[],
      metadata?: Record<string, unknown>
    ): Promise<boolean> => {
      const api = store.api
      const trimmed = text.trim()
      const hasPayload = Boolean(trimmed) || hasMessageAttachments(metadata)
      const targetConvId = api && hasPayload ? await ensureConversationId() : null
      if (!api || !targetConvId) {
        return false
      }
      const sent = await api.send({
        expectedAccountId: accountId,
        conversationId: targetConvId,
        clientId: ClientMessageIdSchema.parse(createNonSecureContextUuid()),
        text: trimmed,
        ...(mentions?.length ? { mentions } : {}),
        ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {})
      })
      if (!sent.ok) {
        setError(chatErrorSentence(sent.error))
        return false
      }
      setError(null)
      setTailMessages((prev) =>
        prev.some((m) => m.clientId === sent.value.clientId) ? prev : [...prev, sent.value]
      )
      return true
    },
    [accountId, ensureConversationId, store.api]
  )

  const inviteOwnBot = useCallback(
    async (botId: BotId, mentionableBy: BotMentionableByView): Promise<boolean> => {
      const api = store.api
      const targetConvId = api ? await ensureConversationId() : null
      if (!api || !targetConvId) {
        return false
      }
      const res = await api.inviteGroupBot({ conversationId: targetConvId, botId, mentionableBy })
      setError(res.ok ? null : chatErrorSentence(res.error))
      return res.ok
    },
    [ensureConversationId, store.api]
  )

  const retry = useCallback(
    (clientId: ClientMessageId) => void store.api?.retry({ clientId }),
    [store.api]
  )
  const discard = useCallback(
    (clientId: ClientMessageId) => void store.api?.discard({ clientId }),
    [store.api]
  )

  return {
    conversation,
    messages,
    reachable,
    registeredLocalBotIds: botDirectory?.registeredLocalIds ?? NO_REGISTERED_BOTS,
    botDirectorySync: botDirectory?.syncState ?? 'idle',
    botDirectoryFailure: botDirectory?.failure ?? null,
    refreshBotDirectory,
    botDirectoryOff: botDirectory?.off ?? false,
    botDirectoryBlock: botDirectory?.blockedBy ?? null,
    previewEnrollment: botDirectory?.previewEnrollment,
    loadingInitial,
    loadingEarlier,
    hasMore,
    error,
    send,
    inviteOwnBot,
    retry,
    discard,
    loadEarlier
  }
}
