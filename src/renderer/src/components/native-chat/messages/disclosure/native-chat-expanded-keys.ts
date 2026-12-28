/** How many turns or sections a reader can hold open; past it the oldest closes. */
const MAX_EXPANDED_KEYS = 128

/** Opens or closes `key`, dropping the oldest open one when the set is full. */
export function toggleNativeChatExpandedKey(
  current: ReadonlySet<string>,
  key: string
): ReadonlySet<string> {
  const next = new Set(current)
  if (next.has(key)) {
    next.delete(key)
  } else {
    if (next.size >= MAX_EXPANDED_KEYS) {
      const oldest = next.values().next().value
      if (oldest) {
        next.delete(oldest)
      }
    }
    next.add(key)
  }
  return next
}

/** Remember the reader’s explicit choice over inferred state, evicting the oldest choice at capacity. */
export function chooseNativeChatExpanded(
  current: ReadonlyMap<string, boolean>,
  key: string,
  open: boolean
): ReadonlyMap<string, boolean> {
  if (current.get(key) === open) {
    return current
  }
  const next = new Map(current)
  next.delete(key)
  next.set(key, open)
  if (next.size > MAX_EXPANDED_KEYS) {
    const oldest = next.keys().next().value
    if (oldest !== undefined) {
      next.delete(oldest)
    }
  }
  return next
}

/** Remembers which turn an opened run belongs to, or forgets a closed one. */
export function noteNativeChatOpenedRun(
  current: ReadonlyMap<string, string>,
  { runId, turnKey, open }: { runId: string; turnKey: string; open: boolean }
): ReadonlyMap<string, string> {
  if (open ? current.get(runId) === turnKey : !current.has(runId)) {
    return current
  }
  const next = new Map(current)
  next.delete(runId)
  if (open) {
    next.set(runId, turnKey)
    if (next.size > MAX_EXPANDED_KEYS) {
      next.delete(next.keys().next().value!)
    }
  }
  return next
}
