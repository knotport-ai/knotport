import type { ConversationAssociatedTab } from './conversation-associated-tabs'
import { clearPersistedConversationTabColors } from './conversation-tab-colors'

const STORAGE_KEY = 'knotport:conversation-associated-tabs:v1'

function isValidPersistedTab(value: unknown): value is ConversationAssociatedTab {
  if (!value || typeof value !== 'object') {
    return false
  }
  const entry = value as Record<string, unknown>
  return (
    typeof entry.id === 'string' &&
    (entry.originKind === 'people' || entry.originKind === 'group') &&
    typeof entry.accountId === 'string' &&
    typeof entry.originId === 'string' &&
    typeof entry.kind === 'string' &&
    typeof entry.title === 'string' &&
    typeof entry.worktreeId === 'string' &&
    typeof entry.createdAt === 'number' &&
    typeof entry.updatedAt === 'number'
  )
}

export function readPersistedAssociatedTabs(): Record<
  string,
  readonly ConversationAssociatedTab[]
> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      return {}
    }
    const result: Record<string, readonly ConversationAssociatedTab[]> = {}
    for (const [key, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list)) {
        continue
      }
      const valid = list.filter(isValidPersistedTab)
      if (valid.length > 0) {
        result[key] = valid
      }
    }
    return result
  } catch {
    return {}
  }
}

export function persistAssociatedTabs(
  byKey: Record<string, readonly ConversationAssociatedTab[]>
): void {
  try {
    const persistent = Object.fromEntries(
      Object.entries(byKey).flatMap(([key, tabs]) => {
        const saved = tabs.filter((tab) => tab.source !== 'file' || tab.kind === 'document')
        return saved.length > 0 ? [[key, saved]] : []
      })
    )
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(persistent))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export function clearPersistedConversationAssociatedTabs(): void {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage unavailability.
  }
  clearPersistedConversationTabColors()
}
