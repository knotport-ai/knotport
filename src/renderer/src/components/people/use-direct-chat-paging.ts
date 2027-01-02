// The loaded pages of one direct chat. A contact's chat can be replaced by a newer one that counts its
// messages from one again, so every page and cursor belongs to the chat it was read for.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import type {
  ChatHistoryPage,
  ConversationId,
  MessageView
} from '../../../../shared/conversations/chat-view'
import { mergeOlderMessages } from './chat-conversation-state'
import { chatErrorSentence, type ChatClientStore } from './chat-client-store'
import { shareStructure } from './chat-snapshot-sharing'

type Cursor = { hasMore: boolean; nextBeforeSequence: number | null }
type LoadedPages = {
  /** Anew for each chat, so an answer for an earlier one finds no place. */
  readonly session: object
  readonly conversationId: ConversationId | null
  readonly tail: readonly MessageView[]
  readonly tailCursor: Cursor
  readonly older: ReadonlyMap<number, MessageView>
  /** Null until an older page is loaded; the newest page's own cursor leads on until then. */
  readonly olderCursor: Cursor | null
  readonly loadingEarlier: boolean
}

const EMPTY_MESSAGES: readonly MessageView[] = []
const NO_OLDER: ReadonlyMap<number, MessageView> = new Map()

const cursorOf = ({ hasMore, nextBeforeSequence }: Cursor): Cursor => ({
  hasMore,
  nextBeforeSequence
})

export function useDirectChatPaging(
  store: ChatClientStore,
  conversationId: ConversationId | null,
  setError: (message: string) => void
) {
  const fresh = (): LoadedPages => {
    const cached = conversationId ? store.getCachedHistory(conversationId) : null
    return {
      session: {},
      conversationId,
      tail: cached?.messages ?? EMPTY_MESSAGES,
      tailCursor: cached ? cursorOf(cached) : { hasMore: false, nextBeforeSequence: null },
      older: NO_OLDER,
      olderCursor: null,
      loadingEarlier: false
    }
  }
  const [stored, setPages] = useState(fresh)
  let pages = stored
  if (pages.conversationId !== conversationId) {
    pages = fresh()
    setPages(pages)
  }
  const { session } = pages
  const { hasMore, nextBeforeSequence } = pages.olderCursor ?? pages.tailCursor
  const loadingFor = useRef<object | null>(null)
  const shown = useRef<object | null>(null)
  useLayoutEffect(() => {
    shown.current = session
  }, [session])

  const update = useCallback(
    (change: (pages: LoadedPages) => LoadedPages) =>
      setPages((prev) => (prev.session === session ? change(prev) : prev)),
    [session]
  )

  const showTail = useCallback(
    (page: Pick<ChatHistoryPage<unknown>, 'messages'> & Cursor) =>
      update((prev) => ({
        ...prev,
        tail: shareStructure(prev.tail, page.messages),
        tailCursor: cursorOf(page)
      })),
    [update]
  )

  const addToTail = useCallback(
    (message: MessageView) =>
      update((prev) =>
        prev.tail.some((row) => row.clientId === message.clientId)
          ? prev
          : { ...prev, tail: [...prev.tail, message] }
      ),
    [update]
  )

  const loadEarlier = useCallback(() => {
    const api: ChatApi | null = store.api
    if (
      !api ||
      !conversationId ||
      !hasMore ||
      nextBeforeSequence === null ||
      loadingFor.current === session
    ) {
      return
    }
    loadingFor.current = session
    update((prev) => ({ ...prev, loadingEarlier: true }))
    void api
      .history({ conversationId, beforeSequence: nextBeforeSequence })
      .then((res) => {
        if (shown.current !== session) {
          return
        }
        if (!res.ok) {
          setError(chatErrorSentence(res.error))
          return
        }
        update((prev) => ({
          ...prev,
          older: mergeOlderMessages(prev.older, res.value.messages),
          olderCursor: cursorOf(res.value)
        }))
      })
      .finally(() => {
        if (loadingFor.current === session) {
          loadingFor.current = null
        }
        update((prev) => ({ ...prev, loadingEarlier: false }))
      })
  }, [store.api, conversationId, hasMore, nextBeforeSequence, session, setError, update])

  const trimOlderHistory = useCallback(
    () =>
      update((prev) => {
        if (!prev.olderCursor) {
          return prev
        }
        const cached = conversationId ? store.getCachedHistory(conversationId) : null
        return {
          ...prev,
          older: NO_OLDER,
          olderCursor: null,
          tailCursor: cached ? cursorOf(cached) : prev.tailCursor
        }
      }),
    [conversationId, store, update]
  )

  const { tail, older, loadingEarlier } = pages
  return useMemo(
    () => ({
      tail,
      older,
      hasMore,
      loadingEarlier,
      showTail,
      addToTail,
      loadEarlier,
      trimOlderHistory
    }),
    [tail, older, hasMore, loadingEarlier, showTail, addToTail, loadEarlier, trimOlderHistory]
  )
}
