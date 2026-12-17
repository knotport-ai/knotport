import type { Bot } from '../../../../../shared/bot-types'
import type { RateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../../../shared/agent-accounts/host-system-default-usage'
import { isProviderAuthenticated } from '../../../../../shared/bots/provider-health'
import { readPausedAccountIds } from '../../../../../shared/settings/paused-accounts'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

const fastModels = {
  codex: 'gpt-5.6-luna',
  claude: 'haiku',
  antigravity: 'gemini-4-neon-low'
} as const

type Provider = keyof typeof fastModels
export type ScanModel = { agentId: Provider; model: string }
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

// A paid overage balance, predicted reset, or successful login alone cannot authorize a scan.
export function scanModels(
  state: RateLimitState | null,
  settings: Settings,
  held: ReadonlySet<string>,
  now = Date.now(),
  bot?: Pick<Bot, 'agent' | 'launch'>
) {
  const candidates: (ScanModel & { remaining: number })[] = []
  if (!state) {
    return candidates
  }
  for (const agentId of ['codex', 'antigravity', 'claude'] as const) {
    const reading = state[agentId]
    const metadata = reading?.usageMetadata
    const target = state[`${agentId}Target`]
    if (
      !reading ||
      reading.provider !== agentId ||
      reading.status !== 'ok' ||
      reading.error ||
      !Number.isFinite(reading.updatedAt) ||
      reading.updatedAt <= 0 ||
      reading.updatedAt > now ||
      now - reading.updatedAt > 20 * 60000 ||
      metadata?.failureKind ||
      metadata?.authFailureAccount ||
      !isProviderAuthenticated(agentId, state) ||
      settings.disabledTuiAgents?.includes(agentId) ||
      settings.agentCmdOverrides?.[agentId]?.trim() ||
      held.has(agentId) ||
      target?.runtime === 'wsl' ||
      metadata?.readingAccount?.runtime === 'wsl' ||
      (state.liveLimits?.[agentId]?.until ?? 0) > now ||
      (reading.liveLimit?.until ?? 0) > now ||
      (metadata?.retryAtMs ?? 0) > now
    ) {
      continue
    }

    const account = selectedAccount(agentId, state, settings)
    const slot =
      account ?? (agentId === 'antigravity' ? 'default' : HOST_SYSTEM_DEFAULT_USAGE_IDS[agentId])
    if (
      (metadata?.readingAccount && metadata.readingAccount.accountId !== account) ||
      (metadata?.account?.id && metadata.account.id !== account) ||
      readPausedAccountIds(settings, agentId).has(slot) ||
      (settings.accountCooldowns?.[agentId]?.[slot] ?? 0) > now
    ) {
      continue
    }

    const requested =
      (bot?.agent === agentId ? bot.launch?.model : undefined) ??
      settings.agentLaunchChoices?.[agentId]?.model
    const model =
      requested && requested !== 'default' && !requested.startsWith('-')
        ? requested
        : fastModels[agentId]
    const buckets = reading.buckets ?? []
    const gemini = buckets.filter((bucket) => bucket.id?.startsWith('gemini-'))
    // The provider summary combines distinct pools. Only launch against the measured Gemini pool.
    const windows =
      agentId === 'antigravity'
        ? gemini
        : [
            reading.session,
            reading.weekly,
            reading.monthly,
            ...buckets,
            model.includes('fable') ? reading.fableWeekly : null
          ].filter((w) => w != null)
    if (
      !windows.length ||
      windows.some(
        (w) =>
          !Number.isFinite(w.usedPercent) ||
          w.usedPercent < 0 ||
          w.usedPercent >= 95 ||
          (w.resetsAt !== null && w.resetsAt <= now)
      )
    ) {
      continue
    }
    const remaining = Math.min(...windows.map((w) => 100 - w.usedPercent))
    candidates.push({
      agentId,
      model:
        agentId === 'antigravity' && !model.startsWith('gemini-') ? fastModels.antigravity : model,
      remaining
    })
  }
  const score = (entry: (typeof candidates)[number]) =>
    entry.remaining +
    ((bot?.agent ?? settings.defaultTuiAgent) === entry.agentId && entry.remaining >= 15 ? 100 : 0)
  return candidates.sort((a, b) => score(b) - score(a))
}
