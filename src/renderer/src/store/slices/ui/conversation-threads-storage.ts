import type { PersistedConversationThread } from '../../../../../shared/conversations/conversation-thread-types'
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'
import type { ConversationThread } from './conversation-threads-hydration'

const STORAGE_KEY = 'knotport:conversation-threads:v1'
const TOMBSTONES_STORAGE_KEY = 'knotport:conversation-thread-tombstones:v1'
const SIDEBAR_EXPANDED_STORAGE_KEY = 'knotport:conversation-sidebar-expanded:v1'
const MAX_DERIVED_TITLE_LEN = 44

/** Strips common Markdown syntax so discussion titles and anchor excerpts display clean plain text. */
export function stripMarkdownForPlainText(raw: string): string {
  return formatPlainTextPreview(raw)
}

export function deriveThreadTitleFromSnippet(snippet: string, fallback = 'Discussion'): string {
  for (const line of snippet.split(/\r?\n/)) {
    const clean = formatPlainTextPreview(line, { maxLength: MAX_DERIVED_TITLE_LEN })
    if (clean) {
      return clean
    }
  }
  const whole = formatPlainTextPreview(snippet, { maxLength: MAX_DERIVED_TITLE_LEN })
  return whole || fallback
}

function isValidPersistedThread(value: unknown): value is ConversationThread {
  if (!value || typeof value !== 'object') {
    return false
  }
  const entry = value as Record<string, unknown>
  return (
    typeof entry.id === 'string' &&
    (entry.originKind === 'people' || entry.originKind === 'group') &&
    typeof entry.accountId === 'string' &&
    typeof entry.originId === 'string' &&
    typeof entry.title === 'string' &&
    typeof entry.createdAt === 'number' &&
    Number.isFinite(entry.createdAt) &&
    typeof entry.updatedAt === 'number' &&
    Number.isFinite(entry.updatedAt)
  )
}

function normalizePersistedThread(entry: ConversationThread): ConversationThread {
  const cleanTitle = stripMarkdownForPlainText(entry.title).replace(/\s+/g, ' ').trim()
  const cleanSnippet = entry.anchorSnippet
    ? stripMarkdownForPlainText(entry.anchorSnippet).replace(/\s+/g, ' ').trim()
    : null
  return {
    id: entry.id,
    originKind: entry.originKind,
    accountId: entry.accountId,
    originId: entry.originId,
    conversationId: entry.conversationId ?? null,
    title: cleanTitle || entry.title,
    anchorMessageId: entry.anchorMessageId ?? null,
    anchorAuthorName: entry.anchorAuthorName ?? null,
    anchorSnippet: cleanSnippet || entry.anchorSnippet || null,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt
  }
}

export function sanitizePersistedThreadsMap(
  raw: unknown
): Record<string, readonly ConversationThread[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const result: Record<string, readonly ConversationThread[]> = {}
  for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) {
      continue
    }
    const valid = list.filter(isValidPersistedThread).map(normalizePersistedThread)
    if (valid.length > 0) {
      result[key] = valid
    }
  }
  return result
}

export function sanitizeDeletedThreadIdsMap(raw: unknown): Record<string, readonly string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const result: Record<string, readonly string[]> = {}
  for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) {
      continue
    }
    const valid = [
      ...new Set(list.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ]
    if (valid.length > 0) {
      result[key] = valid
    }
  }
  return result
}

export function sanitizeSidebarExpandedMap(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const result: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'boolean') {
      result[key] = value
    }
  }
  return result
}

function readJsonStorage<T>(key: string, sanitize: (raw: unknown) => T, fallback: T): T {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    return raw ? sanitize(JSON.parse(raw) as unknown) : fallback
  } catch {
    return fallback
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export const readPersistedThreads = (): Record<string, readonly ConversationThread[]> =>
  readJsonStorage(STORAGE_KEY, sanitizePersistedThreadsMap, {})

export const readPersistedDeletedThreadIds = (): Record<string, readonly string[]> =>
  readJsonStorage(TOMBSTONES_STORAGE_KEY, sanitizeDeletedThreadIdsMap, {})

export const readPersistedSidebarExpanded = (): Record<string, boolean> =>
  readJsonStorage(SIDEBAR_EXPANDED_STORAGE_KEY, sanitizeSidebarExpandedMap, {})

function syncUiPatch(patch: {
  conversationThreadsByKey?: Record<string, PersistedConversationThread[]>
  deletedConversationThreadIdsByKey?: Record<string, string[]>
  conversationSidebarExpandedByKey?: Record<string, boolean>
}): void {
  try {
    const uiSet = typeof window !== 'undefined' ? window.api?.ui?.set : undefined
    if (typeof uiSet === 'function') {
      void uiSet(patch).catch(() => undefined)
    }
  } catch {
    // Ignore when Electron preload bridge is unavailable.
  }
}

export function persistThreads(
  byKey: Record<string, readonly ConversationThread[]>,
  options?: {
    deletedByKey?: Record<string, readonly string[]>
    expandedByKey?: Record<string, boolean>
  }
): void {
  writeJsonStorage(STORAGE_KEY, byKey)
  if (options?.deletedByKey) {
    writeJsonStorage(TOMBSTONES_STORAGE_KEY, options.deletedByKey)
  }
  if (options?.expandedByKey) {
    writeJsonStorage(SIDEBAR_EXPANDED_STORAGE_KEY, options.expandedByKey)
  }
  const threadsPatch: Record<string, PersistedConversationThread[]> = {}
  for (const [key, list] of Object.entries(byKey)) {
    if (list.length > 0) {
      threadsPatch[key] = list.map((item) => ({ ...item }))
    }
  }
  const deletedPatch: Record<string, string[]> | undefined = options?.deletedByKey
    ? Object.fromEntries(
        Object.entries(options.deletedByKey)
          .filter(([, list]) => list.length > 0)
          .map(([key, list]) => [key, [...list]])
      )
    : undefined
  syncUiPatch({
    conversationThreadsByKey: threadsPatch,
    ...(deletedPatch ? { deletedConversationThreadIdsByKey: deletedPatch } : {}),
    ...(options?.expandedByKey
      ? { conversationSidebarExpandedByKey: { ...options.expandedByKey } }
      : {})
  })
}

export function persistSidebarExpanded(byKey: Record<string, boolean>): void {
  writeJsonStorage(SIDEBAR_EXPANDED_STORAGE_KEY, byKey)
  syncUiPatch({ conversationSidebarExpandedByKey: { ...byKey } })
}

export function mergeDeletedThreadIds(
  localByKey: Record<string, readonly string[]>,
  incomingByKey: Record<string, readonly string[]>
): Record<string, readonly string[]> {
  const merged: Record<string, readonly string[]> = {}
  for (const key of new Set([...Object.keys(localByKey), ...Object.keys(incomingByKey)])) {
    const combined = [...new Set([...(localByKey[key] ?? []), ...(incomingByKey[key] ?? [])])]
    if (combined.length > 0) {
      merged[key] = combined
    }
  }
  return merged
}

export function mergeHydratedThreads(
  localByKey: Record<string, readonly ConversationThread[]>,
  incomingByKey: Record<string, readonly ConversationThread[]>,
  deletedByKey: Record<string, readonly string[]>
): Record<string, readonly ConversationThread[]> {
  const merged: Record<string, readonly ConversationThread[]> = {}
  for (const key of new Set([...Object.keys(localByKey), ...Object.keys(incomingByKey)])) {
    const deletedSet = new Set(deletedByKey[key] ?? [])
    const byId = new Map<string, ConversationThread>()
    for (const entry of incomingByKey[key] ?? []) {
      if (!deletedSet.has(entry.id)) {
        byId.set(entry.id, entry)
      }
    }
    for (const entry of localByKey[key] ?? []) {
      if (deletedSet.has(entry.id)) {
        continue
      }
      const prev = byId.get(entry.id)
      if (!prev || entry.updatedAt >= prev.updatedAt) {
        byId.set(entry.id, entry)
      }
    }
    const list = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
    if (list.length > 0) {
      merged[key] = list
    }
  }
  return merged
}

export function mirrorHydratedThreadsToLocalStorage(
  threadsByKey: Record<string, readonly ConversationThread[]>,
  deletedByKey: Record<string, readonly string[]>,
  expandedByKey: Record<string, boolean>
): void {
  writeJsonStorage(STORAGE_KEY, threadsByKey)
  writeJsonStorage(TOMBSTONES_STORAGE_KEY, deletedByKey)
  writeJsonStorage(SIDEBAR_EXPANDED_STORAGE_KEY, expandedByKey)
}

export function clearPersistedConversationThreads(): void {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY)
    globalThis.localStorage?.removeItem(TOMBSTONES_STORAGE_KEY)
    globalThis.localStorage?.removeItem(SIDEBAR_EXPANDED_STORAGE_KEY)
  } catch {
    // Ignore storage unavailability.
  }
}
