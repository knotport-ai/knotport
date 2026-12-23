import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { PersistedUIState } from '../../../../../shared/knotport-profiles/persisted-ui-state-types'
import {
  extractDiscussionId,
  extractMessageThread
} from '../../../../../shared/conversations/message-thread'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { ConversationOrigin, ConversationOriginKind } from './conversation-associated-tabs'

export type ConversationThread = {
  id: string
  originKind: ConversationOriginKind
  accountId: AccountId
  originId: string
  conversationId: ConversationId | null
  title: string
  anchorMessageId: string | null
  anchorAuthorName: string | null
  anchorSnippet: string | null
  createdAt: number
  updatedAt: number
}

export type CreateConversationThreadOptions = {
  title?: string
  anchorMessageId?: string | null
  anchorAuthorName?: string | null
  anchorSnippet?: string | null
  activate?: boolean
}

export type MessageDiscussionAnchor = {
  messageId: string
  /** The same message's local ID, which discussions started before it synced are anchored to. */
  clientMessageId?: string
  authorName?: string | null
  snippet: string
  defaultTitle?: string
}

export type HydratableThreadMessage = {
  clientId?: string
  serverId?: string | null
  messageId?: string
  body?: string
  metadata?: Record<string, unknown> | null
  threadId?: string | null
  createdAt?: string
}
import {
  deriveThreadTitleFromSnippet,
  mergeDeletedThreadIds,
  mergeHydratedThreads,
  mirrorHydratedThreadsToLocalStorage,
  sanitizeDeletedThreadIdsMap,
  sanitizePersistedThreadsMap,
  sanitizeSidebarExpandedMap,
  stripMarkdownForPlainText
} from './conversation-threads-storage'

function parseTimestampMs(iso: string | undefined, fallback: number): number {
  if (!iso) {
    return fallback
  }
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : fallback
}

function findAnchorSnippet(
  messages: readonly HydratableThreadMessage[],
  anchorMessageId: string | null
): string | null {
  if (!anchorMessageId) {
    return null
  }
  const anchorMsg = messages.find(
    (m) =>
      m.clientId === anchorMessageId ||
      m.serverId === anchorMessageId ||
      m.messageId === anchorMessageId
  )
  if (!anchorMsg?.body) {
    return null
  }
  return stripMarkdownForPlainText(anchorMsg.body).replace(/\s+/g, ' ').trim() || anchorMsg.body
}

/** Pure diff that discovers threads from synced messages while preserving local renames and delete tombstones. */
export function computeHydratedThreadsFromMessages(args: {
  origin: ConversationOrigin
  messages: readonly HydratableThreadMessage[]
  existing: readonly ConversationThread[]
  deletedIds: readonly string[]
  now?: number
}): { nextList: readonly ConversationThread[]; addedAny: boolean } | null {
  const { origin, messages, existing, deletedIds } = args
  if (messages.length === 0) {
    return null
  }
  const now = args.now ?? Date.now()
  const discovered = new Map<
    string,
    {
      id: string
      title: string | null
      anchorMessageId: string | null
      createdAt: number
      updatedAt: number
    }
  >()
  for (const msg of messages) {
    // A discussion between bots is read inside its card, never as a tab or a sidebar thread.
    if (extractDiscussionId(msg.metadata)) {
      continue
    }
    const meta = extractMessageThread(msg.metadata)
    const id = meta?.id ?? (msg.threadId?.trim() || null)
    if (!id) {
      continue
    }
    const ts = parseTimestampMs(msg.createdAt, now)
    const rawTitle = meta?.title?.trim()
    const cleanTitle = rawTitle
      ? stripMarkdownForPlainText(rawTitle).replace(/\s+/g, ' ').trim() || null
      : null
    const prev = discovered.get(id)
    if (!prev) {
      discovered.set(id, {
        id,
        title: cleanTitle,
        anchorMessageId: meta?.anchorMessageId ?? null,
        createdAt: ts,
        updatedAt: ts
      })
    } else {
      discovered.set(id, {
        id,
        title: prev.title ?? cleanTitle,
        anchorMessageId: prev.anchorMessageId ?? meta?.anchorMessageId ?? null,
        createdAt: Math.min(prev.createdAt, ts),
        updatedAt: Math.max(prev.updatedAt, ts)
      })
    }
  }
  if (discovered.size === 0) {
    return null
  }

  const deletedSet = new Set(deletedIds)
  const existingById = new Map(existing.map((entry) => [entry.id, entry]))
  let changed = false
  let addedAny = false
  const updatedExisting = existing.map((entry) => {
    const seen = discovered.get(entry.id)
    if (!seen) {
      return entry
    }
    const nextAnchorId = entry.anchorMessageId ?? seen.anchorMessageId
    const nextAnchorSnippet = entry.anchorSnippet ?? findAnchorSnippet(messages, nextAnchorId)
    if (nextAnchorId !== entry.anchorMessageId || nextAnchorSnippet !== entry.anchorSnippet) {
      changed = true
      return { ...entry, anchorMessageId: nextAnchorId, anchorSnippet: nextAnchorSnippet }
    }
    return entry
  })

  const additions: ConversationThread[] = []
  for (const seen of discovered.values()) {
    if (deletedSet.has(seen.id) || existingById.has(seen.id)) {
      continue
    }
    const anchorSnippet = findAnchorSnippet(messages, seen.anchorMessageId)
    additions.push({
      id: seen.id,
      originKind: origin.kind,
      accountId: origin.accountId,
      originId: origin.originId,
      conversationId: origin.conversationId ?? null,
      title:
        seen.title ??
        (anchorSnippet ? deriveThreadTitleFromSnippet(anchorSnippet, 'New thread') : 'New thread'),
      anchorMessageId: seen.anchorMessageId,
      anchorAuthorName: null,
      anchorSnippet,
      createdAt: seen.createdAt,
      updatedAt: seen.updatedAt
    })
    changed = true
    addedAny = true
  }

  if (!changed) {
    return null
  }
  additions.sort((a, b) => b.createdAt - a.createdAt)
  return { nextList: [...additions, ...updatedExisting], addedAny }
}

/** Merges persisted Electron UI thread state into the Zustand store without clobbering local edits. */
export function hydrateConversationThreadsFromPersistedUI(
  ui: Partial<PersistedUIState>,
  current: {
    conversationThreadsByKey: Record<string, readonly ConversationThread[]>
    deletedConversationThreadIdsByKey: Record<string, readonly string[]>
    conversationSidebarExpandedByKey: Record<string, boolean>
  }
): {
  conversationThreadsByKey: Record<string, readonly ConversationThread[]>
  deletedConversationThreadIdsByKey: Record<string, readonly string[]>
  conversationSidebarExpandedByKey: Record<string, boolean>
} {
  const incomingDeleted = sanitizeDeletedThreadIdsMap(ui.deletedConversationThreadIdsByKey)
  const deletedConversationThreadIdsByKey = mergeDeletedThreadIds(
    current.deletedConversationThreadIdsByKey,
    incomingDeleted
  )
  const incomingThreads = sanitizePersistedThreadsMap(ui.conversationThreadsByKey)
  const conversationThreadsByKey = mergeHydratedThreads(
    current.conversationThreadsByKey,
    incomingThreads,
    deletedConversationThreadIdsByKey
  )
  const incomingExpanded = sanitizeSidebarExpandedMap(ui.conversationSidebarExpandedByKey)
  const conversationSidebarExpandedByKey = {
    ...incomingExpanded,
    ...current.conversationSidebarExpandedByKey
  }
  if (
    Object.keys(incomingThreads).length > 0 ||
    Object.keys(incomingDeleted).length > 0 ||
    Object.keys(incomingExpanded).length > 0
  ) {
    mirrorHydratedThreadsToLocalStorage(
      conversationThreadsByKey,
      deletedConversationThreadIdsByKey,
      conversationSidebarExpandedByKey
    )
  }
  return {
    conversationThreadsByKey,
    deletedConversationThreadIdsByKey,
    conversationSidebarExpandedByKey
  }
}
