import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationAssociatedTab,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import { getChatClientStore } from '@/components/people/chat-client-store'
import { useChatAgentRuns } from '@/components/people/use-chat-agent-runs'
import type { ConversationId, GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { filterConversationAssociatedTabs } from './conversation-item-scoping'
import {
  buildConversationSidebarItems,
  countConversationSidebarStatuses,
  resolveConversationBotMembers,
  type ConversationSidebarChildItem,
  type ConversationSidebarItemStatus,
  type ConversationSidebarStatusCounts,
  type ConversationSidebarTreeState
} from './conversation-sidebar-tree-model'
import { useConversationTabStatuses } from './use-conversation-tab-statuses'

export type {
  ConversationSidebarChildItem,
  ConversationSidebarItemStatus,
  ConversationSidebarStatusCounts,
  ConversationSidebarTreeState
}

const EMPTY_ASSOCIATED_TABS: readonly ConversationAssociatedTab[] = []
const EMPTY_THREADS: readonly ConversationThread[] = []
const EMPTY_DELEGATIONS: readonly DelegationView[] = []

/**
 * Resolves associated sub-chats, handoff tabs, active bot runs, and linked delegations for a
 * People 1:1 DM or Group sidebar row, returning Bot-style status counts & expandable child rows.
 */
export function useConversationSidebarTree({
  origin,
  conversationId: explicitConversationId = null,
  botMembers: explicitBotMembers,
  extraNeedsYouCount = 0,
  isConversationActive = false
}: {
  origin: ConversationOrigin | null
  conversationId?: ConversationId | null
  botMembers?: readonly GroupBotMemberView[]
  extraNeedsYouCount?: number
  isConversationActive?: boolean
}): ConversationSidebarTreeState {
  const originKey = origin ? conversationOriginKey(origin) : ''
  const rawAssociatedTabs = useAppStore(
    (s) =>
      (originKey ? s.conversationAssociatedTabsByKey[originKey] : undefined) ??
      EMPTY_ASSOCIATED_TABS
  )
  const activeAssociatedTabId = useAppStore((s) =>
    originKey ? (s.activeAssociatedTabByConversation[originKey] ?? null) : null
  )
  const threads = useAppStore(
    (s) => (originKey ? s.conversationThreadsByKey[originKey] : undefined) ?? EMPTY_THREADS
  )
  const activeThreadId = useAppStore((s) =>
    originKey ? (s.activeConversationThreadByKey[originKey] ?? null) : null
  )
  const expanded = useAppStore((s) =>
    originKey ? Boolean(s.conversationSidebarExpandedByKey[originKey]) : false
  )
  const toggleSidebarExpanded = useAppStore((s) => s.toggleConversationSidebarExpanded)

  // Resolve Direct ConversationId from chatClientStore snapshot when not passed explicitly.
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const resolvedConversationId: ConversationId | null = useMemo(() => {
    if (explicitConversationId) {
      return explicitConversationId
    }
    if (
      origin?.kind === 'people' &&
      chatSnapshot.status === 'ready' &&
      chatSnapshot.accountId === origin.accountId
    ) {
      return (
        chatSnapshot.conversationsByPeer[origin.originId as typeof origin.accountId]?.id ?? null
      )
    }
    return null
  }, [chatSnapshot, explicitConversationId, origin])

  const associatedTabs = useMemo(
    () =>
      origin
        ? filterConversationAssociatedTabs(rawAssociatedTabs, {
            originKind: origin.kind,
            accountId: origin.accountId,
            originId: origin.originId,
            conversationId: resolvedConversationId
          })
        : EMPTY_ASSOCIATED_TABS,
    [origin, rawAssociatedTabs, resolvedConversationId]
  )

  const resolvedBotMembers = useMemo(
    () =>
      origin
        ? resolveConversationBotMembers({
            explicitBotMembers,
            chatSnapshot,
            kind: origin.kind,
            accountId: origin.accountId,
            scopeId: origin.originId,
            conversationId: resolvedConversationId
          })
        : undefined,
    [chatSnapshot, explicitBotMembers, origin, resolvedConversationId]
  )

  const rawActiveRuns = useChatAgentRuns(resolvedConversationId)
  const activeRuns = useMemo(
    () =>
      resolvedConversationId
        ? rawActiveRuns.filter((run) => run.conversationId === resolvedConversationId)
        : [],
    [rawActiveRuns, resolvedConversationId]
  )
  const tabStatuses = useConversationTabStatuses(associatedTabs)

  // Only load delegations on demand (when expanded, active, or when server reports needsYouCount > 0)
  // so idle collapsed sidebar rows never trigger redundant IPC reads.
  const shouldReadDelegations = Boolean(
    resolvedConversationId && (expanded || extraNeedsYouCount > 0 || isConversationActive)
  )
  const [delegations, setDelegations] = useState<readonly DelegationView[]>(EMPTY_DELEGATIONS)
  const chatRevision = chatSnapshot.status === 'ready' ? chatSnapshot.revision : 0

  useEffect(() => {
    if (!origin || chatSnapshot.status !== 'ready' || chatSnapshot.accountId !== origin.accountId) {
      return
    }
    const lastMessage =
      origin.kind === 'group'
        ? chatSnapshot.groups?.find((g) => g.id === origin.originId)?.lastMessage
        : chatSnapshot.conversationsByPeer[origin.originId as typeof origin.accountId]?.lastMessage
    const recent = resolvedConversationId ? chatStore.getRecentMessages(resolvedConversationId) : []
    const candidates = lastMessage ? [lastMessage, ...recent] : recent
    if (candidates.length > 0) {
      useAppStore.getState().hydrateConversationThreadsFromMessages(origin, candidates)
    }
  }, [chatRevision, chatSnapshot, chatStore, origin, resolvedConversationId])

  useEffect(() => {
    const api = chatStore.api
    if (!api || !resolvedConversationId || !shouldReadDelegations) {
      setDelegations(EMPTY_DELEGATIONS)
      return
    }
    setDelegations((prev) =>
      prev.every((d) => d.conversationId === resolvedConversationId) ? prev : EMPTY_DELEGATIONS
    )
    let cancelled = false
    void api
      .listDelegations({ conversationId: resolvedConversationId, state: 'all', limit: 50 })
      .then((res) => {
        if (!cancelled && res.ok) {
          setDelegations(res.value.filter((d) => d.conversationId === resolvedConversationId))
        }
      })
    return () => {
      cancelled = true
    }
  }, [chatRevision, chatStore.api, resolvedConversationId, shouldReadDelegations])

  // Read again at each chat change, and only while a run needs the message it answers.
  const runMessages = useMemo(
    () =>
      chatRevision >= 0 && resolvedConversationId && activeRuns.length > 0
        ? [
            ...chatStore.getRecentMessages(resolvedConversationId),
            ...(chatStore.getCachedHistory(resolvedConversationId)?.messages ?? []),
            ...(chatStore.getCachedGroupHistory(resolvedConversationId)?.messages ?? [])
          ]
        : [],
    [activeRuns, chatRevision, chatStore, resolvedConversationId]
  )

  const items = useMemo<ConversationSidebarChildItem[]>(
    () =>
      origin
        ? buildConversationSidebarItems({
            origin,
            threads,
            associatedTabs,
            activeRuns,
            delegations,
            botMembers: resolvedBotMembers,
            messages: runMessages,
            tabStatuses,
            isConversationActive,
            activeAssociatedTabId,
            activeThreadId
          })
        : [],
    [
      activeAssociatedTabId,
      activeRuns,
      activeThreadId,
      associatedTabs,
      delegations,
      isConversationActive,
      origin,
      resolvedBotMembers,
      runMessages,
      tabStatuses,
      threads
    ]
  )

  const counts = useMemo(
    () => countConversationSidebarStatuses(items, extraNeedsYouCount),
    [extraNeedsYouCount, items]
  )

  const isExpanded = items.length > 0 && expanded
  const hasActiveVisibleChild =
    isExpanded &&
    items.some((item) => (item.kind === 'thread' || item.kind === 'associated-tab') && item.active)

  return {
    originKey,
    hasChildren: items.length > 0,
    expanded: isExpanded,
    hasActiveVisibleChild,
    toggleExpanded: () => {
      if (originKey && items.length > 0) {
        toggleSidebarExpanded(originKey)
      }
    },
    counts,
    items
  }
}
