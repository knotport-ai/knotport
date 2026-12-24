import { useConversationOutgoing } from '../conversations/use-conversation-outgoing'
// Renderer hook for a 1:1 People direct conversation: subscribes to `CHAT_CHANGED`, lazily opens
// the conversation, pages message history, dispatches durable sends/retries/discards, and advances
// the monotonic `read` cursor while the pane is visible in a focused window.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  BotId,
  BotMentionableByView,
  ClientMessageId,
  ConversationId,
  DirectConversationView,
  MessageMentionView,
  MessageView,
  RetryUnsentMessage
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
import {
  mergeOlderMessagesBySeq,
  useConversationReadCursor,
  type DirectChatState
} from './direct-chat-state'
export { type DirectChatState } from './direct-chat-state'

const EMPTY_MESSAGES: readonly MessageView[] = []
const NO_REGISTERED_BOTS: readonly BotId[] = []

export function useDirectChat(
  accountId: AccountId,
  personId: AccountId,
  visible = true
): DirectChatState {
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
  const tailPagingRef = useRef<{ hasMore: boolean; nextBeforeSequence: number | null }>({
    hasMore: initialCached?.hasMore ?? false,
    nextBeforeSequence: initialCached?.nextBeforeSequence ?? null
  })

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

  useEffect(() => {
    if (!conversationId) {
      return
    }
    return store.retainActiveConversation?.(conversationId)
  }, [conversationId, store])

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

  useLayoutEffect(() => {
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
        tailPagingRef.current = {
          hasMore: res.value.hasMore,
          nextBeforeSequence: res.value.nextBeforeSequence
        }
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

  useConversationReadCursor(store.api, conversationId, visible && windowFocused, summary)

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
        setOlderBySeq((prev) => mergeOlderMessagesBySeq(prev, res.value.messages))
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

  const post = useCallback(
    async (
      clientId: ClientMessageId,
      text: string,
      mentions?: MessageMentionView[],
      metadata?: Record<string, unknown>
    ): Promise<MessageView | null> => {
      const api = store.api
      if (!api) {
        return null
      }
      const conversationId = await ensureConversationId()
      if (!conversationId) {
        return null
      }
      const sent = await api.send({
        expectedAccountId: accountId,
        conversationId,
        clientId,
        text,
        ...(mentions?.length ? { mentions } : {}),
        ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {})
      })
      setError(sent.ok ? null : chatErrorSentence(sent.error))
      return sent.ok ? sent.value : null
    },
    [accountId, ensureConversationId, store.api]
  )

  const onRecorded = useCallback((message: MessageView) => {
    setTailMessages((prev) =>
      prev.some((row) => row.clientId === message.clientId) ? prev : [...prev, message]
    )
  }, [])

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

  const trimOlderHistory = useCallback(() => {
    if (!hasLoadedOlderRef.current && olderBySeq.size === 0) {
      return
    }
    hasLoadedOlderRef.current = false
    setOlderBySeq((prev) => (prev.size === 0 ? prev : new Map()))
    const cached = conversationId ? store.getCachedHistory(conversationId) : null
    setHasMore(cached?.hasMore ?? tailPagingRef.current.hasMore)
    setNextBeforeSeq(cached?.nextBeforeSequence ?? tailPagingRef.current.nextBeforeSequence)
  }, [conversationId, olderBySeq.size, store])

  const retry = useCallback<RetryUnsentMessage>(
    (clientId, withoutBotIds) => void store.api?.retry({ clientId, withoutBotIds }),
    [store.api]
  )
  const discard = useCallback(
    (clientId: ClientMessageId) => void store.api?.discard({ clientId }),
    [store.api]
  )

  const outgoing = useConversationOutgoing({
    accountId,
    conversationId,
    messages,
    post,
    onRecorded,
    retryRecorded: retry,
    discardRecorded: discard
  })

  return {
    conversation,
    ...outgoing,
    reachable,
    registeredLocalBotIds: botDirectory?.registeredLocalIds ?? NO_REGISTERED_BOTS,
    botDirectorySync: botDirectory?.syncState ?? 'idle',
    botDirectoryFailure: botDirectory?.failure ?? null,
    botDirectoryRetryAt: botDirectory?.retryAt ?? null,
    refreshBotDirectory,
    botDirectoryOff: botDirectory?.off ?? false,
    botDirectoryBlock: botDirectory?.blockedBy ?? null,
    botDirectoryRefusedBots: botDirectory?.refusedBots,
    botDirectoryKeyReplaceable: botDirectory?.signingKeyReplaceable,
    previewEnrollment: botDirectory?.previewEnrollment,
    loadingInitial,
    loadingEarlier,
    hasMore,
    error,
    inviteOwnBot,
    loadEarlier,
    hasOlderLoaded: olderBySeq.size > 0,
    trimOlderHistory
  }
}
