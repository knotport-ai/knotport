/** Deduplicates and sanitizes a persisted list of pinned sidebar IDs, preserving order. */
export function normalizePinnedIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > 0 && !seen.has(entry)) {
      seen.add(entry)
      result.push(entry)
    }
  }
  return result
}

export function isPinnedKey(
  pinnedSet: ReadonlySet<string>,
  primaryId: string,
  aliasIds?: readonly (string | null | undefined)[]
): boolean {
  if (pinnedSet.size === 0) {
    return false
  }
  if (primaryId.length > 0 && pinnedSet.has(primaryId)) {
    return true
  }
  if (!aliasIds) {
    return false
  }
  return aliasIds.some((id) => typeof id === 'string' && id.length > 0 && pinnedSet.has(id))
}

/** Toggles an ID in a pinned list; removes any alias IDs too when unpinning. */
export function togglePinnedId(
  current: readonly string[],
  id: string,
  aliasIds?: readonly (string | null | undefined)[]
): string[] {
  if (typeof id !== 'string' || id.length === 0) {
    return [...current]
  }
  const normalized = normalizePinnedIds(current)
  const keysToMatch = new Set<string>([id])
  if (aliasIds) {
    for (const alias of aliasIds) {
      if (typeof alias === 'string' && alias.length > 0) {
        keysToMatch.add(alias)
      }
    }
  }
  const wasPinned = normalized.some((entry) => keysToMatch.has(entry))
  if (wasPinned) {
    return normalized.filter((entry) => !keysToMatch.has(entry))
  }
  return [...normalized, id]
}

/** Removes any matching IDs from a pinned list; returns the same reference when nothing matched. */
export function removePinnedIds(
  current: readonly string[],
  idsToRemove: readonly (string | null | undefined)[]
): readonly string[] {
  if (current.length === 0 || idsToRemove.length === 0) {
    return current
  }
  const removeSet = new Set(
    idsToRemove.filter((id): id is string => typeof id === 'string' && id.length > 0)
  )
  if (removeSet.size === 0 || !current.some((entry) => removeSet.has(entry))) {
    return current
  }
  return current.filter((entry) => !removeSet.has(entry))
}

/** Stable partition moving pinned items ahead of unpinned items while preserving order within each group. */
export function partitionPinnedFirst<T>(items: readonly T[], isPinned: (item: T) => boolean): T[] {
  if (items.length <= 1) {
    return [...items]
  }
  const pinned: T[] = []
  const unpinned: T[] = []
  for (const item of items) {
    if (isPinned(item)) {
      pinned.push(item)
    } else {
      unpinned.push(item)
    }
  }
  return pinned.length === 0 || unpinned.length === 0 ? [...items] : [...pinned, ...unpinned]
}
