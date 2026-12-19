export const DEFAULT_BROWSER_MEMORY_SAVER_HOURS = 4
export const MIN_BROWSER_MEMORY_SAVER_HOURS = 1
export const MAX_BROWSER_MEMORY_SAVER_HOURS = 168

export const DEFAULT_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE = 6
export const MIN_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE = 0
export const MAX_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE = 64

export const BROWSER_MEMORY_SAVER_BUDGET_GRACE_MS = 15 * 60_000
export const BROWSER_MEMORY_SAVER_PRESSURE_IDLE_MS = 30 * 60_000
export const BROWSER_MEMORY_SAVER_REVISIT_DECAY_MS = 24 * 60 * 60_000

export const DEFAULT_BROWSER_MEMORY_SAVER_SETTINGS = {
  browserGuestWorktreeRetentionBudget: true,
  browserMemorySaverHours: DEFAULT_BROWSER_MEMORY_SAVER_HOURS,
  browserMemorySaverMaxHiddenLive: DEFAULT_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE
} as const

export type BrowserMemorySaverGlobalSettings = {
  /** Settings > Browser > Memory Saver; kept under its earlier kill-switch key so opt-outs carry over. */
  browserGuestWorktreeRetentionBudget?: boolean
  /** Awake hours a hidden page goes unviewed before it is freed. */
  browserMemorySaverHours?: number
  /** Max eligible hidden live tabs before oldest hidden tabs sleep (0 disables LRU budget). */
  browserMemorySaverMaxHiddenLive?: number
}

export type BrowserMemorySaverPolicy = {
  enabled: boolean
  idleMs: number
  /** 0 disables the hidden-live LRU budget for exact legacy time-only parity. */
  maxHiddenLive: number
}

/** Whole hours in range; missing or malformed persisted values fall back to the default. */
export function getEffectiveBrowserMemorySaverHours(hours: unknown): number {
  if (typeof hours !== 'number' || !Number.isFinite(hours)) {
    return DEFAULT_BROWSER_MEMORY_SAVER_HOURS
  }
  return Math.min(
    MAX_BROWSER_MEMORY_SAVER_HOURS,
    Math.max(MIN_BROWSER_MEMORY_SAVER_HOURS, Math.round(hours))
  )
}

/** Whole tab count in range (0 disables the hidden-live cap); malformed values fall back to default. */
export function getEffectiveBrowserMemorySaverMaxHiddenLive(maxHiddenLive: unknown): number {
  if (typeof maxHiddenLive !== 'number' || !Number.isFinite(maxHiddenLive)) {
    return DEFAULT_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE
  }
  return Math.min(
    MAX_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE,
    Math.max(MIN_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE, Math.round(maxHiddenLive))
  )
}

export function readBrowserMemorySaverPolicy(
  settings: BrowserMemorySaverGlobalSettings | null | undefined
): BrowserMemorySaverPolicy {
  return {
    enabled: settings?.browserGuestWorktreeRetentionBudget !== false,
    idleMs: getEffectiveBrowserMemorySaverHours(settings?.browserMemorySaverHours) * 60 * 60_000,
    maxHiddenLive: getEffectiveBrowserMemorySaverMaxHiddenLive(
      settings?.browserMemorySaverMaxHiddenLive
    )
  }
}
