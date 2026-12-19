import { hasUsageData } from '../agent-usage/display/usage-provider-windows'
import type {
  ExtraUsageBalance,
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitState,
  RateLimitWindow,
  UsageRateLimitFailureKind
} from '../agent-usage/rate-limits/rate-limit-types'
import type { BotAgent } from '../bot-types'

const UNAUTHENTICATED_FAILURE_KINDS: ReadonlySet<UsageRateLimitFailureKind> = new Set([
  'missing-credentials',
  'stale-token',
  'no-subscription',
  'cli-unavailable'
])

export function rateLimitsForBotAgent(
  agent: BotAgent,
  rateLimits: RateLimitState | null | undefined
): ProviderRateLimits | null {
  if (!rateLimits) {
    return null
  }
  const reading = readingForAgent(agent, rateLimits)
  const provider = agent === 'opencode' || agent === 'opencode2' ? 'opencode-go' : agent
  return reading?.provider === provider ? reading : null
}

function readingForAgent(agent: BotAgent, rateLimits: RateLimitState): ProviderRateLimits | null {
  switch (agent) {
    case 'claude':
      return rateLimits.claude
    case 'codex':
      return rateLimits.codex
    case 'antigravity':
      return rateLimits.antigravity
    case 'gemini':
      return rateLimits.gemini
    case 'grok':
      return rateLimits.grok
    case 'cursor':
      return rateLimits.cursor
    case 'copilot':
      return rateLimits.copilot
    case 'kimi':
      return rateLimits.kimi
    case 'opencode':
    case 'opencode2':
      return rateLimits.opencodeGo
    // These agents do not publish a rate-limit reading.
    case 'aug':
    case 'cline':
    case 'codebuddy':
    case 'devin':
    case 'droid':
    case 'dsh':
    case 'goose':
    case 'hermes':
    case 'kilo':
    case 'kiro':
    case 'mimo-code':
    case 'omp':
    case 'openai-dots':
    case 'pi':
    case 'qoder-cn':
    case 'qwen-code':
      return null
  }
}

function hasOverageHeadroom(extra: ExtraUsageBalance | null | undefined): boolean {
  if (!extra?.enabled) {
    return false
  }
  if (extra.unit === 'credits') {
    return extra.unlimited || extra.balance > 0
  }
  return extra.spentPercent !== null ? extra.spentPercent < 100 : (extra.balance ?? 0) > 0
}

function windowRemainingPercent(
  window: RateLimitWindow | null | undefined,
  now: number
): number | null {
  if (!window) {
    return null
  }
  if (window.resetsAt !== null && Number.isFinite(window.resetsAt) && window.resetsAt <= now) {
    return 100
  }
  return Math.max(0, Math.min(100, 100 - window.usedPercent))
}

function bucketPoolKey(bucket: RateLimitBucket): string {
  const group = bucket.group?.trim()
  if (group) {
    return group.toLowerCase()
  }
  const idPrefix = bucket.id ? /^([a-z0-9]+)-/i.exec(bucket.id)?.[1] : undefined
  if (idPrefix) {
    return idPrefix.toLowerCase()
  }
  return bucket.name.trim().toLowerCase() || 'default'
}

/**
 * Best available quota pool headroom across model buckets: within a pool all windows must have room,
 * while across pools (e.g. Antigravity Gemini vs 3p) any healthy pool allows turns to run.
 */
function bucketPoolsHeadroom(buckets: readonly RateLimitBucket[], now: number): number | null {
  if (buckets.length === 0) {
    return null
  }
  const byPool = new Map<string, number>()
  for (const bucket of buckets) {
    const remaining = windowRemainingPercent(bucket, now)
    if (remaining === null) {
      continue
    }
    const key = bucketPoolKey(bucket)
    const prev = byPool.get(key)
    byPool.set(key, prev === undefined ? remaining : Math.min(prev, remaining))
  }
  if (byPool.size === 0) {
    return null
  }
  let best = 0
  for (const remaining of byPool.values()) {
    if (remaining > best) {
      best = remaining
    }
  }
  return best
}

export function isProviderRateLimited(
  agent: BotAgent,
  rateLimits: RateLimitState | null | undefined,
  now = Date.now()
): boolean {
  return (
    (rateLimits?.liveLimits?.[agent]?.until ?? 0) > now ||
    isUsageReadingLimited(rateLimitsForBotAgent(agent, rateLimits), now)
  )
}

/**
 * Account-wide windows that block every model on the provider when spent.
 * Antigravity's `session` and `weekly` fields are derived rollups of `buckets`, not independent
 * account-wide caps, so pool-level headroom is evaluated via `bucketPoolsHeadroom` instead.
 */
function accountLevelWindows(reading: ProviderRateLimits): (RateLimitWindow | null | undefined)[] {
  if (reading.provider === 'antigravity' && reading.buckets && reading.buckets.length > 0) {
    return []
  }
  return [reading.session, reading.weekly, reading.monthly]
}

export function isUsageReadingLimited(reading: ProviderRateLimits | null, now: number): boolean {
  if (!reading) {
    return false
  }
  if ((reading.liveLimit?.until ?? 0) > now) {
    return true
  }
  if (
    reading.status === 'error' &&
    reading.usageMetadata?.failureKind === 'rate-limited' &&
    (reading.usageMetadata.retryAtMs ?? reading.updatedAt + 5 * 60_000) > now
  ) {
    return true
  }
  if (reading.status !== 'ok' && !hasUsageData(reading)) {
    return false
  }
  if (hasOverageHeadroom(reading.extraUsage)) {
    return false
  }
  for (const window of accountLevelWindows(reading)) {
    const remaining = windowRemainingPercent(window, now)
    if (remaining !== null && remaining <= 0) {
      return true
    }
  }
  if (reading.buckets && reading.buckets.length > 0) {
    const bestPool = bucketPoolsHeadroom(reading.buckets, now)
    if (bestPool !== null && bestPool <= 0) {
      return true
    }
  }
  if (reading.prepaidBalance) {
    if (!reading.prepaidBalance.available) {
      return true
    }
    if (
      reading.prepaidBalance.entries.length > 0 &&
      reading.prepaidBalance.entries.every((entry) => entry.total <= 0)
    ) {
      return true
    }
  }
  return false
}

export function isProviderAuthenticated(
  agent: BotAgent,
  rateLimits: RateLimitState | null | undefined,
  authenticatedAgents?: ReadonlySet<BotAgent> | readonly BotAgent[]
): boolean {
  const reading = rateLimitsForBotAgent(agent, rateLimits)
  if (reading) {
    if (
      reading.status === 'unavailable' ||
      reading.usageMetadata?.unverifiableOwner ||
      reading.usageMetadata?.ownerNotSetUp
    ) {
      return false
    }
    if (
      reading.usageMetadata?.failureKind &&
      UNAUTHENTICATED_FAILURE_KINDS.has(reading.usageMetadata.failureKind)
    ) {
      return false
    }
    if (
      reading.status === 'ok' ||
      (hasUsageData(reading) && reading.usageMetadata?.lastSuccessfulSource)
    ) {
      return true
    }
  }
  if (rateLimits) {
    if (
      (agent === 'grok' && rateLimits.grokAuthConfigured) ||
      (agent === 'cursor' && rateLimits.cursorAuthConfigured) ||
      (agent === 'copilot' && rateLimits.copilotAuthConfigured) ||
      ((agent === 'opencode' || agent === 'opencode2') && rateLimits.opencodeGoApiKeyConfigured) ||
      (agent === 'antigravity' &&
        Boolean(rateLimits.antigravityAccounts?.some((entry) => entry.active || entry.selected)))
    ) {
      return true
    }
  }
  if (authenticatedAgents) {
    const set =
      authenticatedAgents instanceof Set ? authenticatedAgents : new Set(authenticatedAgents)
    return set.has(agent)
  }
  return false
}

export function providerRemainingHeadroomPercent(
  agent: BotAgent,
  rateLimits: RateLimitState | null | undefined,
  now = Date.now()
): number | null {
  const reading = rateLimitsForBotAgent(agent, rateLimits)
  if (!reading) {
    return null
  }
  if (isProviderRateLimited(agent, rateLimits, now)) {
    return 0
  }
  if (hasOverageHeadroom(reading.extraUsage)) {
    return 100
  }
  const accountRemaining = accountLevelWindows(reading)
    .map((window) => windowRemainingPercent(window, now))
    .filter((value): value is number => value !== null)
  const accountMin = accountRemaining.length > 0 ? Math.min(...accountRemaining) : null
  const bucketBest = reading.buckets?.length ? bucketPoolsHeadroom(reading.buckets, now) : null
  if (accountMin !== null && bucketBest !== null) {
    return Math.min(accountMin, bucketBest)
  }
  return accountMin ?? bucketBest
}
