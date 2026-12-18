import type { Bot } from '../../../../../shared/bot-types'
import type {
  ProviderRateLimits,
  RateLimitState,
  RateLimitWindow,
  UsageRateLimitFailureKind
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../../../shared/agent-accounts/host-system-default-usage'
import { isProviderAuthenticated } from '../../../../../shared/bots/provider-health'
import {
  isClaudeLiveSessionWaiting,
  isUsageWaitingForCli
} from '../../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'
import { readPausedAccountIds } from '../../../../../shared/settings/paused-accounts'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

const fastModels = {
  codex: 'gpt-5.6-luna',
  claude: 'haiku',
  antigravity: 'gemini-4-neon-low'
} as const

type Provider = keyof typeof fastModels
export type ScanModel = { agentId: Provider; model: string }
/** `measured`: a fresh reading shows headroom. Otherwise nothing shows the quota is spent. */
export type ScanCandidate = ScanModel & { remaining: number; measured: boolean }
export type ScanSkip = { agentId: Provider; reason: ScanSkipReason }
export type ScanSkipReason =
  | 'disabled'
  | 'custom-command'
  | 'held'
  | 'live-limit'
  | 'wsl'
  | 'no-reading'
  | 'signed-out'
  | 'other-account'
  | 'paused-account'
  | 'cooldown'
  | 'exhausted'
  | 'unreadable'
type Settings = Partial<
  Pick<
    GlobalSettings,
    | 'defaultTuiAgent'
    | 'agentLaunchChoices'
    | 'agentCmdOverrides'
    | 'disabledTuiAgents'
    | 'pausedAccounts'
    | 'accountCooldowns'
    | 'activeClaudeManagedAccountId'
    | 'activeCodexManagedAccountId'
    | 'activeClaudeManagedAccountIdsByRuntime'
    | 'activeCodexManagedAccountIdsByRuntime'
  >
>

// A reading older than this is the last known level, not a measurement of the current window.
const FRESH_MS = 20 * 60000
// Leave room for the scan itself and for other work sharing the window.
const SPENT_PERCENT = 95
const SIGNED_OUT: ReadonlySet<UsageRateLimitFailureKind> = new Set([
  'missing-credentials',
  'refreshable-credentials-without-token',
  'missing-scope',
  'no-subscription',
  'cli-unavailable'
])
// Ties between unmeasured providers favor the cheapest fast model first.
const unmeasuredOrder: Record<Provider, number> = { claude: 3, antigravity: 2, codex: 1 }

function selectedAccount(provider: Provider, state: RateLimitState, settings: Settings) {
  if (provider === 'antigravity') {
    const accounts = state.antigravityAccounts
    return (
      accounts?.find((a) => a.selected)?.accountId ??
      accounts?.find((a) => a.active)?.accountId ??
      state.antigravity?.usageMetadata?.account?.id ??
      null
    )
  }
  const byRuntime =
    provider === 'codex'
      ? settings.activeCodexManagedAccountIdsByRuntime
      : settings.activeClaudeManagedAccountIdsByRuntime
  if (byRuntime) {
    return byRuntime.host
  }
  return (
    (provider === 'codex'
      ? settings.activeCodexManagedAccountId
      : settings.activeClaudeManagedAccountId) ?? null
  )
}

/** Headroom left in a window. A window whose reset has passed starts over. */
function headroom(window: RateLimitWindow, now: number): number | null {
  if (!Number.isFinite(window.usedPercent) || window.usedPercent < 0) {
    return null
  }
  if (window.resetsAt !== null && Number.isFinite(window.resetsAt) && window.resetsAt <= now) {
    return 100
  }
  return Math.max(0, 100 - Math.min(100, window.usedPercent))
}

function quotaWindows(agentId: Provider, reading: ProviderRateLimits, model: string) {
  const buckets = reading.buckets ?? []
  if (agentId === 'antigravity') {
    // The provider summary combines distinct pools. Only the Gemini pool answers a Gemini model.
    return buckets.filter((bucket) => bucket.id?.startsWith('gemini-'))
  }
  return [
    reading.session,
    reading.weekly,
    reading.monthly,
    ...buckets,
    model.includes('fable') ? reading.fableWeekly : null
  ].filter((window) => window != null)
}

/** The last session readings Claude reported. Older than their reset, they say nothing. */
function claudeHistoryHeadroom(reading: ProviderRateLimits, now: number) {
  const history = reading.usageMetadata?.claudeLastReading
  let lowest = 100
  for (const entry of [history?.session, history?.weekly]) {
    const level = entry && headroom({ ...entry, windowMinutes: 0, resetDescription: null }, now)
    if (level === null) {
      return null
    }
    lowest = Math.min(lowest, level ?? 100)
  }
  return lowest
}

type Assessment = { remaining: number; measured: boolean } | { skip: ScanSkipReason }

function assess(
  agentId: Provider,
  reading: ProviderRateLimits,
  model: string,
  now: number
): Assessment {
  const metadata = reading.usageMetadata
  // Usage waits on the provider's own CLI or a live session. That is an unknown level, not a spent one.
  if (
    (agentId === 'claude' && isClaudeLiveSessionWaiting(reading)) ||
    isUsageWaitingForCli(reading)
  ) {
    const remaining = agentId === 'claude' ? claudeHistoryHeadroom(reading, now) : 100
    if (remaining === null) {
      return { skip: 'unreadable' }
    }
    return remaining <= 100 - SPENT_PERCENT ? { skip: 'exhausted' } : { remaining, measured: false }
  }
  if (metadata?.failureKind === 'rate-limited' && (metadata.retryAtMs ?? 0) > now) {
    return { skip: 'live-limit' }
  }
  const windows = quotaWindows(agentId, reading, model)
  const levels = windows.map((window) => headroom(window, now))
  const known = levels.filter((level): level is number => level !== null)
  if (known.length < levels.length) {
    return { skip: 'unreadable' }
  }
  const remaining = known.length ? Math.min(...known) : null
  if (remaining !== null && remaining <= 100 - SPENT_PERCENT) {
    return { skip: 'exhausted' }
  }
  const fresh =
    reading.status === 'ok' &&
    !reading.error &&
    !metadata?.failureKind &&
    !((metadata?.retryAtMs ?? 0) > now) &&
    Number.isFinite(reading.updatedAt) &&
    reading.updatedAt > 0 &&
    reading.updatedAt <= now &&
    now - reading.updatedAt <= FRESH_MS
  if (fresh && remaining !== null) {
    return { remaining, measured: true }
  }
  // A reading paused while the window was in the background, a failed refresh, or an unmeasured
  // pool keeps its last known level. Only an observed refusal or a spent window rules it out.
  if ((metadata?.retryAtMs ?? 0) > now) {
    return { skip: 'live-limit' }
  }
  return { remaining: remaining ?? 100, measured: false }
}

/** Every provider that may run a scan now, best first, and why the others may not. */
export function planScanModels(
  state: RateLimitState | null,
  settings: Settings,
  held: ReadonlySet<string>,
  now = Date.now(),
  bot?: Pick<Bot, 'agent' | 'launch'>
) {
  const candidates: ScanCandidate[] = []
  const skipped: ScanSkip[] = []
  if (!state) {
    return { candidates, skipped }
  }
  for (const agentId of ['codex', 'antigravity', 'claude'] as const) {
    const skip = (reason: ScanSkipReason) => skipped.push({ agentId, reason })
    const reading = state[agentId]
    const metadata = reading?.usageMetadata
    const target = state[`${agentId}Target`]
    if (settings.disabledTuiAgents?.includes(agentId)) {
      skip('disabled')
      continue
    }
    if (settings.agentCmdOverrides?.[agentId]?.trim()) {
      skip('custom-command')
      continue
    }
    if (held.has(agentId)) {
      skip('held')
      continue
    }
    if (target?.runtime === 'wsl' || metadata?.readingAccount?.runtime === 'wsl') {
      skip('wsl')
      continue
    }
    if (!reading || reading.provider !== agentId) {
      skip('no-reading')
      continue
    }
    if ((state.liveLimits?.[agentId]?.until ?? 0) > now || (reading.liveLimit?.until ?? 0) > now) {
      skip('live-limit')
      continue
    }
    const waiting =
      (agentId === 'claude' && isClaudeLiveSessionWaiting(reading)) || isUsageWaitingForCli(reading)
    // A refresh in flight settles with a state change, which offers the scan again.
    if (!waiting && reading.status !== 'ok' && reading.status !== 'error') {
      skip('no-reading')
      continue
    }
    if (
      (metadata?.failureKind && SIGNED_OUT.has(metadata.failureKind)) ||
      metadata?.authFailureAccount ||
      // A provider waiting on its own CLI, or a failed refresh, proves its login when the scan checks it.
      (reading.status === 'ok' && !isProviderAuthenticated(agentId, state))
    ) {
      skip('signed-out')
      continue
    }

    const account = selectedAccount(agentId, state, settings)
    const slot =
      account ?? (agentId === 'antigravity' ? 'default' : HOST_SYSTEM_DEFAULT_USAGE_IDS[agentId])
    if (
      (metadata?.readingAccount && metadata.readingAccount.accountId !== account) ||
      (metadata?.account?.id && metadata.account.id !== account)
    ) {
      skip('other-account')
      continue
    }
    if (readPausedAccountIds(settings, agentId).has(slot)) {
      skip('paused-account')
      continue
    }
    if ((settings.accountCooldowns?.[agentId]?.[slot] ?? 0) > now) {
      skip('cooldown')
      continue
    }

    const requested =
      (bot?.agent === agentId ? bot.launch?.model : undefined) ??
      settings.agentLaunchChoices?.[agentId]?.model
    const preferred =
      requested && requested !== 'default' && !requested.startsWith('-')
        ? requested
        : fastModels[agentId]
    const model =
      agentId === 'antigravity' && !preferred.startsWith('gemini-')
        ? fastModels.antigravity
        : preferred
    const assessment = assess(agentId, reading, model, now)
    if ('skip' in assessment) {
      skip(assessment.skip)
      continue
    }
    candidates.push({ agentId, model, ...assessment })
  }
  const favored = bot?.agent ?? settings.defaultTuiAgent
  const score = (entry: ScanCandidate) =>
    entry.measured
      ? 1000 + entry.remaining + (favored === entry.agentId && entry.remaining >= 15 ? 100 : 0)
      : unmeasuredOrder[entry.agentId] + (favored === entry.agentId ? 10 : 0)
  candidates.sort((a, b) => score(b) - score(a))
  return { candidates, skipped }
}

// A paid overage balance or a predicted reset alone cannot authorize a scan. An unread level can,
// once the provider's own login is confirmed and nothing shows its window spent.
export function scanModels(
  state: RateLimitState | null,
  settings: Settings,
  held: ReadonlySet<string>,
  now = Date.now(),
  bot?: Pick<Bot, 'agent' | 'launch'>
): ScanCandidate[] {
  return planScanModels(state, settings, held, now, bot).candidates
}
