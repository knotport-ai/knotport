import { flashConversationPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { conversationOriginKey, type ConversationOrigin } from './conversation-associated-tabs'
import {
  isConversationOriginActive,
  openConversationOriginChat
} from './conversation-origin-activation'
import {
  computeHydratedThreadsFromMessages,
  type ConversationThread,
  type CreateConversationThreadOptions,
  type HydratableThreadMessage,
  type MessageDiscussionAnchor
} from './conversation-threads-hydration'
import {
  clearPersistedConversationThreads,
  deriveThreadTitleFromSnippet,
  persistThreads,
  readPersistedDeletedThreadIds,
  readPersistedThreads,
  stripMarkdownForPlainText
} from './conversation-threads-storage'
import type { UISliceGet, UISliceSet } from './ui-slice-contract'

export {
  clearPersistedConversationThreads,
  deriveThreadTitleFromSnippet,
  stripMarkdownForPlainText,
  type ConversationThread,
  type CreateConversationThreadOptions,
  type HydratableThreadMessage
}

export type ConversationThreadsSlice = {
  conversationThreadsByKey: Record<string, readonly ConversationThread[]>
  deletedConversationThreadIdsByKey: Record<string, readonly string[]>
  activeConversationThreadByKey: Record<string, string | null>
  closedConversationThreadTabsByKey: Record<string, readonly string[]>
  createConversationThread: (
    origin: ConversationOrigin,
    options?: CreateConversationThreadOptions
  ) => ConversationThread
  selectConversationThread: (origin: ConversationOrigin, threadId: string | null) => void
  closeConversationThreadTab: (originKey: string, threadId: string) => void
  renameConversationThread: (originKey: string, threadId: string, title: string) => void
  deleteConversationThread: (originKey: string, threadId: string) => void
  openMessageDiscussion: (
    origin: ConversationOrigin,
    anchor: MessageDiscussionAnchor
  ) => ConversationThread
  hydrateConversationThreadsFromMessages: (
    origin: ConversationOrigin,
    messages: readonly HydratableThreadMessage[]
  ) => void
}

function removeClosedThreadTab(
  byKey: Record<string, readonly string[]>,
  originKey: string,
  threadId: string | null
): Record<string, readonly string[]> {
  const list = threadId ? byKey[originKey] : undefined
  return list?.includes(threadId!)
    ? { ...byKey, [originKey]: list.filter((id) => id !== threadId) }
    : byKey
}

function activateThreadPatch(
  state: Pick<
    {
      activeConversationThreadByKey: Record<string, string | null>
      activeAssociatedTabByConversation: Record<string, string | null>
    },
    'activeConversationThreadByKey' | 'activeAssociatedTabByConversation'
  >,
  originKey: string,
  threadId: string | null
) {
  return {
    activeConversationThreadByKey: {
      ...state.activeConversationThreadByKey,
      [originKey]: threadId
    },
    activeAssociatedTabByConversation: {
      ...state.activeAssociatedTabByConversation,
      [originKey]: null
    }
  }
}

export function createConversationThreadsSlice(
  set: UISliceSet,
  get: UISliceGet
): ConversationThreadsSlice {
  return {
    conversationThreadsByKey: readPersistedThreads(),
    deletedConversationThreadIdsByKey: readPersistedDeletedThreadIds(),
    activeConversationThreadByKey: {},
    closedConversationThreadTabsByKey: {},
    createConversationThread: (origin, options) => {
      const originKey = conversationOriginKey(origin)
      const now = Date.now()
      const rawTitle = options?.title?.trim()
      const thread: ConversationThread = {
        id: `thread_${createNonSecureContextUuid()}`,
        originKind: origin.kind,
        accountId: origin.accountId,
        originId: origin.originId,
        conversationId: origin.conversationId ?? null,
        title: rawTitle && rawTitle.length > 0 ? rawTitle : 'New thread',
        anchorMessageId: options?.anchorMessageId ?? null,
        anchorAuthorName: options?.anchorAuthorName ?? null,
        anchorSnippet: options?.anchorSnippet ?? null,
        createdAt: now,
        updatedAt: now
      }
      const activate = options?.activate !== false
      set((state) => {
        const existing = state.conversationThreadsByKey[originKey] ?? []
        const nextByKey = { ...state.conversationThreadsByKey, [originKey]: [thread, ...existing] }
        const nextExpanded = { ...state.conversationSidebarExpandedByKey, [originKey]: true }
        persistThreads(nextByKey, { expandedByKey: nextExpanded })
        return {
          conversationThreadsByKey: nextByKey,
          conversationSidebarExpandedByKey: nextExpanded,
          ...(activate ? activateThreadPatch(state, originKey, thread.id) : {})
        }
      })
      if (activate) {
        const state = get()
        if (!isConversationOriginActive(state, origin)) {
          openConversationOriginChat(state, origin)
        }
        set((current) => activateThreadPatch(current, originKey, thread.id))
      }
      return thread
    },
    selectConversationThread: (origin, threadId) => {
      const originKey = conversationOriginKey(origin)
      const state = get()
      const isOriginActive = isConversationOriginActive(state, origin)
      const currentAssoc = state.activeAssociatedTabByConversation[originKey] ?? null
      const currentThread = state.activeConversationThreadByKey[originKey] ?? null
      const isClosedInStrip =
        threadId !== null &&
        (state.closedConversationThreadTabsByKey[originKey] ?? []).includes(threadId)
      if (
        isOriginActive &&
        currentAssoc === null &&
        currentThread === threadId &&
        !isClosedInStrip
      ) {
        if (!state.isNavigatingHistory) {
          flashConversationPaneRim(originKey)
        }
        return
      }
      if (!isOriginActive) {
        openConversationOriginChat(state, origin)
      }
      set((current) => ({
        ...activateThreadPatch(current, originKey, threadId),
        closedConversationThreadTabsByKey: removeClosedThreadTab(
          current.closedConversationThreadTabsByKey,
          originKey,
          threadId
        )
      }))
    },
    closeConversationThreadTab: (originKey, threadId) => {
      set((state) => {
        const currentClosed = state.closedConversationThreadTabsByKey[originKey] ?? []
        const nextClosed = currentClosed.includes(threadId)
          ? currentClosed
          : [...currentClosed, threadId]
        const currentActive = state.activeConversationThreadByKey[originKey] ?? null
        return {
          closedConversationThreadTabsByKey: {
            ...state.closedConversationThreadTabsByKey,
            [originKey]: nextClosed
          },
          ...(currentActive === threadId
            ? {
                activeConversationThreadByKey: {
                  ...state.activeConversationThreadByKey,
                  [originKey]: null
                }
              }
            : {})
        }
      })
    },
    renameConversationThread: (originKey, threadId, title) => {
      const trimmed = title.trim()
      if (!trimmed) {
        return
      }
      set((state) => {
        const existing = state.conversationThreadsByKey[originKey]
        if (!existing) {
          return state
        }
        const nextByKey = {
          ...state.conversationThreadsByKey,
          [originKey]: existing.map((item) =>
            item.id === threadId ? { ...item, title: trimmed, updatedAt: Date.now() } : item
          )
        }
        persistThreads(nextByKey)
        return { conversationThreadsByKey: nextByKey }
      })
    },
    deleteConversationThread: (originKey, threadId) => {
      set((state) => {
        const existing = state.conversationThreadsByKey[originKey]
        if (!existing) {
          return state
        }
        const nextList = existing.filter((item) => item.id !== threadId)
        const nextByKey = { ...state.conversationThreadsByKey }
        if (nextList.length > 0) {
          nextByKey[originKey] = nextList
        } else {
          delete nextByKey[originKey]
        }
        const existingDeleted = state.deletedConversationThreadIdsByKey[originKey] ?? []
        const nextDeletedByKey = existingDeleted.includes(threadId)
          ? state.deletedConversationThreadIdsByKey
          : {
              ...state.deletedConversationThreadIdsByKey,
              [originKey]: [...existingDeleted, threadId]
            }
        persistThreads(nextByKey, { deletedByKey: nextDeletedByKey })
        const currentActive = state.activeConversationThreadByKey[originKey] ?? null
        return {
          conversationThreadsByKey: nextByKey,
          deletedConversationThreadIdsByKey: nextDeletedByKey,
          closedConversationThreadTabsByKey: removeClosedThreadTab(
            state.closedConversationThreadTabsByKey,
            originKey,
            threadId
          ),
          ...(currentActive === threadId
            ? {
                activeConversationThreadByKey: {
                  ...state.activeConversationThreadByKey,
                  [originKey]: null
                }
              }
            : {})
        }
      })
    },
    openMessageDiscussion: (origin, anchor) => {
      const originKey = conversationOriginKey(origin)
      const existing = get().conversationThreadsByKey[originKey] ?? []
      const { messageId, clientMessageId = messageId } = anchor
      const found = existing.find(
        ({ anchorMessageId: id }) => id === messageId || id === clientMessageId
      )
      if (found) {
        get().selectConversationThread(origin, found.id)
        return found
      }
      const cleanSnippet = stripMarkdownForPlainText(anchor.snippet).replace(/\s+/g, ' ').trim()
      return get().createConversationThread(origin, {
        title: deriveThreadTitleFromSnippet(anchor.snippet, anchor.defaultTitle ?? 'Discussion'),
        anchorMessageId: anchor.messageId,
        anchorAuthorName: anchor.authorName ?? null,
        anchorSnippet: cleanSnippet || anchor.snippet,
        activate: true
      })
    },
    hydrateConversationThreadsFromMessages: (origin, messages) => {
      if (messages.length === 0) {
        return
      }
      const originKey = conversationOriginKey(origin)
      set((state) => {
        const computed = computeHydratedThreadsFromMessages({
          origin,
          messages,
          existing: state.conversationThreadsByKey[originKey] ?? [],
          deletedIds: state.deletedConversationThreadIdsByKey[originKey] ?? []
        })
        if (!computed) {
          return state
        }
        const nextByKey = { ...state.conversationThreadsByKey, [originKey]: computed.nextList }
        const shouldExpand =
          computed.addedAny && state.conversationSidebarExpandedByKey[originKey] === undefined
        const nextExpanded = shouldExpand
          ? { ...state.conversationSidebarExpandedByKey, [originKey]: true }
          : state.conversationSidebarExpandedByKey
        persistThreads(nextByKey, shouldExpand ? { expandedByKey: nextExpanded } : undefined)
        return {
          conversationThreadsByKey: nextByKey,
          ...(shouldExpand ? { conversationSidebarExpandedByKey: nextExpanded } : {})
        }
      })
    }
  }
}
