// Renderer hook for a unified group conversation: subscribes to `CHAT_CHANGED`, pages message
// history via `groupHistory`, dispatches sends/retries/discards, and advances `markRead` while
// visible in a focused window.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ClientMessageIdSchema,
  type ClientMessageId,
  type ConversationId,
  type GroupConversationView,
  type MessageMentionView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { hasMessageAttachments } from '../../../../shared/conversations/chat-attachments'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  chatErrorSentence,
  getChatClientStore,
  mergeConversationMessages
} from '../people/chat-client-store'
import { shareStructure } from '../people/chat-snapshot-sharing'
import { useChatStoreSelection } from '../people/use-chat-store-selection'
import { useWindowForegroundFocused } from '../people/use-window-foreground-focused'

const EMPTY_MESSAGES: readonly MessageView[] = []

export type UnifiedGroupChatState = {
  group: GroupConversationView | null
  messages: readonly MessageView[]
  reachable: boolean
  loadingInitial: boolean
  loadingEarlier: boolean
  hasMore: boolean
  error: string | null
  send: (
    text: string,
    mentions?: readonly MessageMentionView[],
    metadata?: Record<string, unknown>
  ) => Promise<boolean>
  retry: (clientId: ClientMessageId) => void
  discard: (clientId: ClientMessageId) => void
  loadEarlier: () => void
  hasOlderLoaded?: boolean
  trimOlderHistory?: () => void
}

export function useUnifiedGroupChat(
  accountId: AccountId,
  conversationId: ConversationId
): UnifiedGroupChatState {
  const store = getChatClientStore()
  const { ready, summary, reachable, convRevision, recentMessages } = useChatStoreSelection(
    (snapshot, chatStore) => {
      const mine = snapshot.status === 'ready' && snapshot.accountId === accountId
      return {
        ready: mine,
        summary: mine ? (snapshot.groups?.find((g) => g.id === conversationId) ?? null) : null,
        reachable: snapshot.status === 'ready' ? snapshot.reachable : true,
        convRevision: mine ? chatStore.getConversationRevision(conversationId) : 0,
        recentMessages: mine ? chatStore.getRecentMessages(conversationId) : EMPTY_MESSAGES
      }
    }
  )
  const windowFocused = useWindowForegroundFocused()

  const initialCached = store.getCachedGroupHistory(conversationId)
  const [loadedGroup, setLoadedGroup] = useState<GroupConversationView | null>(
    () => initialCached?.conversation ?? null
  )
  const [olderBySeq, setOlderBySeq] = useState<ReadonlyMap<number, MessageView>>(() => new Map())
  const [tailMessages, setTailMessages] = useState<readonly MessageView[]>(
    () => initialCached?.messages ?? []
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

  const group = summary ?? loadedGroup
  const groupRef = useRef(group)
  const hasMoreRef = useRef(hasMore)
  const nextBeforeSeqRef = useRef(nextBeforeSeq)

  useEffect(() => {
    groupRef.current = group
    hasMoreRef.current = hasMore
    nextBeforeSeqRef.current = nextBeforeSeq
  }, [group, hasMore, nextBeforeSeq])

  useEffect(() => {
    hasLoadedOlderRef.current = false
  }, [conversationId])

  useEffect(() => store.retainActiveConversation?.(conversationId), [conversationId, store])

  useEffect(() => {
    if (
      ready &&
      summary === null &&
      loadedGroup !== null &&
      store.getCachedGroupHistory(conversationId) === null
    ) {
      setLoadedGroup(null)
      setTailMessages([])
    }
  }, [ready, summary, loadedGroup, store, conversationId])

  useLayoutEffect(() => {
    const api = store.api
    if (!api) {
      setLoadingInitial(false)
      return
    }
    if (!ready) {
      return
    }
    let cancelled = false
    void store.fetchGroupHistory(conversationId).then(
      (res) => {
        if (cancelled) {
          return
        }
        setLoadingInitial(false)
        if (!res.ok) {
          const snap = store.getSnapshot()
          const stillMember =
            snap.status === 'ready' && (snap.groups?.some((g) => g.id === conversationId) ?? false)
          if (res.error.kind === 'not-found' || (!stillMember && res.error.kind === 'refused')) {
            setLoadedGroup(null)
            setTailMessages([])
          }
          setError(chatErrorSentence(res.error))
          return
        }
        setError(null)
        setLoadedGroup((prev) => shareStructure(prev, res.value.conversation))
        setTailMessages((prev) => shareStructure(prev, res.value.messages))
        store.setCachedGroupHistory(conversationId, res.value)
        tailPagingRef.current = {
          hasMore: res.value.hasMore,
          nextBeforeSequence: res.value.nextBeforeSequence
        }
        if (!hasLoadedOlderRef.current) {
          setHasMore(res.value.hasMore)
          setNextBeforeSeq(res.value.nextBeforeSequence)
        }
      },
      () => {
        if (!cancelled) {
          setLoadingInitial(false)
          setError(chatErrorSentence({ kind: 'unreachable' }))
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [store, conversationId, ready, convRevision])

  const unreadCount = group?.unreadCount ?? 0
  const latestSequence = group?.latestSequence ?? 0
  const readSequence = group?.readSequence ?? 0

  useEffect(() => {
    const api = store.api
    if (!api || !windowFocused) {
      return
    }
    if (unreadCount <= 0 || latestSequence <= readSequence) {
      return
    }
    const timer = setTimeout(() => {
      void api.markRead({ conversationId, sequence: latestSequence })
    }, 120)
    return () => clearTimeout(timer)
  }, [store.api, conversationId, windowFocused, unreadCount, latestSequence, readSequence])

  const messages = useMemo(
    () => mergeConversationMessages(olderBySeq, tailMessages, recentMessages),
    [olderBySeq, tailMessages, recentMessages]
  )

  const loadEarlier = useCallback(() => {
    const api = store.api
    if (!api || !hasMore || nextBeforeSeq === null || loadingEarlierRef.current) {
      return
    }
    loadingEarlierRef.current = true
    setLoadingEarlier(true)
    void api
      .groupHistory({ conversationId, beforeSequence: nextBeforeSeq })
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

  const send = useCallback(
    async (
      text: string,
      mentions?: readonly MessageMentionView[],
      metadata?: Record<string, unknown>
    ): Promise<boolean> => {
      const api = store.api
      const trimmed = text.trim()
      if (!api || (!trimmed && !hasMessageAttachments(metadata))) {
        return false
      }
      const clientId = ClientMessageIdSchema.parse(createNonSecureContextUuid())
      const sent = await api.send({
        expectedAccountId: accountId,
        conversationId,
        clientId,
        text: trimmed,
        ...(mentions && mentions.length > 0 ? { mentions } : {}),
        ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {})
      })
      if (!sent.ok) {
        setError(chatErrorSentence(sent.error))
        return false
      }
      setError(null)
      setTailMessages((prev) => {
        const next = prev.some((m) => m.clientId === sent.value.clientId)
          ? prev
          : [...prev, sent.value]
        const cachedConv =
          groupRef.current ?? store.getCachedGroupHistory(conversationId)?.conversation
        if (cachedConv) {
          store.setCachedGroupHistory(conversationId, {
            conversation: cachedConv,
            messages: next,
            hasMore: hasMoreRef.current,
            nextBeforeSequence: nextBeforeSeqRef.current
          })
        }
        return next
      })
      return true
    },
    [store, accountId, conversationId]
  )

  const retry = useCallback(
    (clientId: ClientMessageId) => {
      if (store.api) {
        void store.api.retry({ clientId })
      }
    },
    [store.api]
  )

  const discard = useCallback(
    (clientId: ClientMessageId) => {
      if (store.api) {
        void store.api.discard({ clientId })
      }
    },
    [store.api]
  )

  const trimOlderHistory = useCallback(() => {
    if (!hasLoadedOlderRef.current && olderBySeq.size === 0) {
      return
    }
    hasLoadedOlderRef.current = false
    setOlderBySeq((prev) => (prev.size === 0 ? prev : new Map()))
    const cached = store.getCachedGroupHistory(conversationId)
    setHasMore(cached?.hasMore ?? tailPagingRef.current.hasMore)
    setNextBeforeSeq(cached?.nextBeforeSequence ?? tailPagingRef.current.nextBeforeSequence)
  }, [conversationId, olderBySeq.size, store])

  return {
    group,
    messages,
    reachable,
    loadingInitial,
    loadingEarlier,
    hasMore,
    error,
    send,
    retry,
    discard,
    loadEarlier,
    hasOlderLoaded: olderBySeq.size > 0,
    trimOlderHistory
  }
}
