const TAB_COLORS_STORAGE_KEY = 'knotport:conversation-tab-colors:v1'

export function readPersistedConversationTabColors(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(TAB_COLORS_STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      return {}
    }
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim().length > 0) {
        result[key] = value.trim()
      }
    }
    return result
  } catch {
    return {}
  }
}

export function persistConversationTabColors(byKey: Record<string, string>): void {
  try {
    globalThis.localStorage?.setItem(TAB_COLORS_STORAGE_KEY, JSON.stringify(byKey))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export function clearPersistedConversationTabColors(): void {
  try {
    globalThis.localStorage?.removeItem(TAB_COLORS_STORAGE_KEY)
  } catch {
    // Ignore storage unavailability.
  }
}

export function updatePersistedConversationTabColors(
  current: Record<string, string>,
  tabKey: string,
  color: string | null
): Record<string, string> {
  const normalized = color?.trim() || null
  const next = { ...current }
  if (normalized) {
    next[tabKey] = normalized
  } else {
    delete next[tabKey]
  }
  persistConversationTabColors(next)
  return next
}
