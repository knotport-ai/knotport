// Bounded LRU map adapter for per-conversation composer drafts.
export const MAX_CONVERSATION_DRAFTS = 64

export function createBoundedDraftsMap(maxEntries = MAX_CONVERSATION_DRAFTS): Map<string, string> {
  const map = new Map<string, string>()
  const originalGet = map.get.bind(map)
  const originalSet = map.set.bind(map)
  map.get = (key: string): string | undefined => {
    const value = originalGet(key)
    if (value !== undefined) {
      map.delete(key)
      originalSet(key, value)
    }
    return value
  }
  map.set = (key: string, value: string): Map<string, string> => {
    map.delete(key)
    originalSet(key, value)
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value
      if (oldest === undefined) {
        break
      }
      map.delete(oldest)
    }
    return map
  }
  return map
}
