export type WorkerAgentConcurrencySettings = {
  /** Workers one agent's account runs at once on this host; later starts wait their turn. Only the
   *  desktop app may write it (PAIRED_DESKTOP_ONLY_HOST_SETTING_KEYS), so workers cannot raise it. */
  maxConcurrentWorkersPerAgent?: number
  adaptiveWorkerConcurrency?: boolean
  maxConcurrentWorkers?: number
}

/** Enough to keep an account busy without spending a day's quota or tripping its rate limit at once. */
export const MAX_CONCURRENT_WORKERS_PER_AGENT_DEFAULT = 3

/** Malformed values fall back to the default, so a bad setting can never lift the cap. */
export function resolveMaxConcurrentWorkersPerAgent(
  settings: WorkerAgentConcurrencySettings | null | undefined
): number {
  const raw = settings?.maxConcurrentWorkersPerAgent
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 1
    ? raw
    : MAX_CONCURRENT_WORKERS_PER_AGENT_DEFAULT
}
