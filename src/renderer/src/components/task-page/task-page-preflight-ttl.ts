export const TASK_PAGE_PREFLIGHT_TTL_MS = 60_000

const lastPreflightRefreshByContextKey = new Map<string, number>()

export function shouldRefreshTaskPagePreflight(input: {
  contextKey: string
  preflightStatusCurrent: boolean
  preflightStatusChecked: boolean
  now?: number
  ttlMs?: number
}): boolean {
  const now = input.now ?? Date.now()
  const ttlMs = input.ttlMs ?? TASK_PAGE_PREFLIGHT_TTL_MS
  if (!input.preflightStatusCurrent || !input.preflightStatusChecked) {
    lastPreflightRefreshByContextKey.set(input.contextKey, now)
    return true
  }
  const lastRefreshedAt = lastPreflightRefreshByContextKey.get(input.contextKey)
  if (lastRefreshedAt !== undefined && now - lastRefreshedAt < ttlMs) {
    return false
  }
  lastPreflightRefreshByContextKey.set(input.contextKey, now)
  return true
}

export function resetTaskPagePreflightTtlForTests(): void {
  lastPreflightRefreshByContextKey.clear()
}
