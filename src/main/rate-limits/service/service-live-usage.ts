import { RateLimitServiceFetchTargets } from './service-fetch-targets'
import { withoutResetWindows } from './service-result-policy'
import { LIVE_CLAUDE_INGEST_DEDUPE_MS, normalizeClaudeConfigDir } from './service-types'
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { ClaudeStatusLineRateLimits } from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import {
  isSameClaudeUsageReset,
  isSameClaudeUsageWindow,
  isStaleClaudeUsageWindow,
  mapClaudeUsageWindow
} from '../providers/claude/claude-usage-window'
import {
  ClaudeLiveUsageSessionReports,
  type ClaudeLiveUsageWindowKind
} from '../providers/claude/claude-live-usage-session-reports'
import { isSameUsageSlot } from '../../../shared/agent-usage/rate-limits/account-usage-observations'
import { providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import {
  liveUsageHomeKey,
  type LiveUsageAccountResolver,
  type LiveUsageProvider
} from '../../providers/accounts/provider-live-usage-accounts'
import type { ClaudeRuntimeAuthPreparation } from '../../claude-accounts/runtime-auth/runtime-auth-types'
import type { NormalizedClaudeAccountSelectionTarget } from '../../claude-accounts/selection/runtime-selection'
import { toRehydratedClaudeLiveRateLimits } from '../providers/claude/claude-live-rate-limits-store'
import {
  resolveClaudeLiveAuthSnapshot,
  resolveClaudeStorageConfigDir,
  type ClaudeLiveUsageSlot
} from '../providers/claude/claude-live-usage-snapshot'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../shared/agent-accounts/host-system-default-usage'

export abstract class RateLimitServiceLiveUsage extends RateLimitServiceFetchTargets {
  private readonly claudeSessionReports = new ClaudeLiveUsageSessionReports()
  protected resolveLiveUsageAccount: LiveUsageAccountResolver = () => undefined

  ingestLiveClaudeRateLimits(event: ClaudeStatusLineRateLimits): void {
    this.acceptLiveClaudeRateLimits(event)
  }

  protected acceptLiveClaudeRateLimits(
    event: ClaudeStatusLineRateLimits,
    slot?: ClaudeLiveUsageSlot
  ): void {
    const configDir = normalizeClaudeConfigDir(event.configDir)
    const snapshot = resolveClaudeLiveAuthSnapshot(configDir, slot, this.lastClaudeAuthSnapshot)
    // Raw status-line receipts carry no launch revision and stay scoped to the selected home.
    if (
      !snapshot ||
      this.publicationStopped ||
      configDir !== snapshot.configDir ||
      (slot?.selectedOnHost && this.claudeFetchTarget.runtime !== 'host')
    ) {
      return
    }
    const cacheId =
      slot && !slot.selectedOnHost
        ? (slot.account.accountId ?? HOST_SYSTEM_DEFAULT_USAGE_IDS.claude)
        : null
    const cached = cacheId
      ? this.inactiveClaudeCache.get(cacheId)
      : this.state.claude === providerDisabledUsageSnapshot('claude')
        ? this.providerUsageGate.peekSuspendedReading('claude')
        : this.state.claude
    const previous =
      !slot ||
      isSameUsageSlot(
        cached?.usageMetadata?.readingAccount ?? cached?.usageMetadata?.attemptedAccount,
        slot.account
      )
        ? cached
        : null
    const now = Date.now()
    const storageConfigDir = resolveClaudeStorageConfigDir(snapshot) ?? configDir
    const reportHome =
      slot && storageConfigDir
        ? (liveUsageHomeKey(storageConfigDir) ?? storageConfigDir)
        : (storageConfigDir ?? snapshot.configDir)
    // Pair paneKey with sessionId so a conversation resumed in two panes cannot interleave into a fake reset.
    const reporterKey = event.sessionId
      ? event.paneKey
        ? JSON.stringify([event.paneKey, event.sessionId])
        : event.sessionId
      : null
    const sessionReports = this.claudeSessionReports
    // An idle session's older snapshot must not roll back newer account usage.
    const keepIfNewer = (
      kind: ClaudeLiveUsageWindowKind,
      incoming: RateLimitWindow | null,
      current: RateLimitWindow | null | undefined
    ): RateLimitWindow | null => {
      if (!incoming) {
        return null
      }
      if (incoming.resetsAt !== null && incoming.resetsAt <= now) {
        return null
      }
      const reset = sessionReports.recordReset(reporterKey, reportHome, kind, incoming, now)
      if (
        current &&
        sessionReports.isUnchanged(reporterKey, reportHome, kind, incoming) &&
        !isSameClaudeUsageWindow(current, incoming) &&
        sessionReports.isResetWindow(reportHome, kind, incoming, now)
      ) {
        return null
      }
      if (
        (isStaleClaudeUsageWindow(current, incoming, now) ||
          (current && incoming.resetsAt === null && incoming.usedPercent < current.usedPercent)) &&
        !(reset && isSameClaudeUsageReset(current?.resetsAt ?? null, incoming.resetsAt))
      ) {
        return null
      }
      return isSameClaudeUsageWindow(current ?? null, incoming) ? (current ?? null) : incoming
    }
    const incomingSession = mapClaudeUsageWindow(event.fiveHour ?? undefined, 300)
    const incomingWeekly = mapClaudeUsageWindow(event.sevenDay ?? undefined, 10080)
    const freshSession = keepIfNewer('session', incomingSession, previous?.session)
    const freshWeekly = keepIfNewer('weekly', incomingWeekly, previous?.weekly)
    if (reporterKey !== null) {
      sessionReports.remember(
        reporterKey,
        reportHome,
        {
          session: incomingSession,
          weekly: incomingWeekly
        },
        now
      )
    }
    if (!freshSession && !freshWeekly) {
      return
    }
    // Kept snapshots can outlive a reset; never relabel a past-reset window as live.
    const inherited = previous ? withoutResetWindows(previous, now) : null
    // Statusline posts carry no plan; keep the one read for this same login, with its account.
    const sameLogin = inherited?.usageMetadata?.authProvenance === snapshot.provenance
    // Partial statusline payloads leave unreported windows unchanged.
    const session = freshSession ?? inherited?.session ?? null
    const weekly = freshWeekly ?? inherited?.weekly ?? null
    // Stale posts that repeat the surviving window must not refresh live-feed age.
    const droppedStale = (incomingSession && !freshSession) || (incomingWeekly && !freshWeekly)
    if (
      droppedStale &&
      isSameClaudeUsageWindow(previous?.session ?? null, session) &&
      isSameClaudeUsageWindow(previous?.weekly ?? null, weekly)
    ) {
      return
    }
    const readingAccount =
      snapshot.readingAccount ?? (sameLogin ? inherited.usageMetadata?.readingAccount : undefined)
    const planType = (sameLogin ? inherited?.planType : undefined) ?? snapshot.planType ?? undefined
    if (cacheId === null) {
      const priorLive =
        this.liveClaudeUsage?.usageMetadata?.authProvenance === snapshot.provenance
          ? withoutResetWindows(this.liveClaudeUsage, now)
          : null
      this.liveClaudeUsage = {
        provider: 'claude',
        session: freshSession ?? priorLive?.session ?? null,
        weekly: freshWeekly ?? priorLive?.weekly ?? null,
        ...(planType ? { planType } : {}),
        updatedAt: now,
        error: null,
        status: 'ok',
        usageMetadata: {
          source: 'live-session',
          lastSuccessfulSource: 'live-session',
          authProvenance: snapshot.provenance,
          ...(snapshot.readingAccount ? { readingAccount: snapshot.readingAccount } : {})
        }
      }
      this.rememberUsageReadingAccount(
        'claude',
        this.claudeFetchTarget,
        snapshot.home,
        snapshot.provenance
      )
    }
    if (
      previous?.status === 'ok' &&
      previous.usageMetadata?.source === 'live-session' &&
      (cacheId || now - previous.updatedAt < LIVE_CLAUDE_INGEST_DEDUPE_MS) &&
      isSameClaudeUsageWindow(previous.session, session) &&
      isSameClaudeUsageWindow(previous.weekly, weekly)
    ) {
      return
    }
    const nextLimits: ProviderRateLimits = {
      provider: 'claude',
      session,
      weekly,
      // Statusline lacks Fable scope and credits; retain the latest OAuth values for this same login.
      fableWeekly: sameLogin ? (inherited.fableWeekly ?? null) : null,
      extraUsage: sameLogin ? (inherited.extraUsage ?? null) : null,
      ...(planType ? { planType } : {}),
      updatedAt: now,
      error: null,
      status: 'ok',
      usageMetadata: {
        source: 'live-session',
        lastSuccessfulSource: 'live-session',
        credentialSource: previous?.usageMetadata?.credentialSource,
        retryAtMs: previous?.usageMetadata?.retryAtMs,
        authProvenance: snapshot.provenance,
        ...(readingAccount ? { readingAccount } : {})
      }
    }
    if (storageConfigDir && (session || weekly)) {
      void this.claudeLiveRateLimitsStore
        .record({
          configDir: storageConfigDir,
          session,
          weekly,
          updatedAt: now,
          ...(nextLimits.planType ? { planType: nextLimits.planType } : {}),
          ...(snapshot.accountScope ? { accountScope: snapshot.accountScope } : {})
        })
        .catch((error: unknown) => {
          console.warn('[rate-limits] Failed to persist Claude statusLine rate limits:', error)
        })
    }
    this.applyLiveUsage(nextLimits, 'claude', cacheId, cacheId === null)
  }

  private applyLiveUsage(
    rateLimits: ProviderRateLimits,
    provider: LiveUsageProvider,
    accountId: string | null,
    includeLegacyStream = false
  ): void {
    let isFetching = false
    if (accountId !== null) {
      const cache = provider === 'claude' ? this.inactiveClaudeCache : this.inactiveCodexCache
      const fetching =
        provider === 'claude' ? this.inactiveClaudeFetching : this.inactiveCodexFetching
      cache.set(accountId, rateLimits)
      isFetching = fetching.has(accountId)
    } else {
      this.activeFailureStreakByProvider[provider] = 0
      this.state = { ...this.state, [provider]: rateLimits }
    }
    this.publishAccountUsage({ provider, accountId, rateLimits, isFetching }, includeLegacyStream)
  }

  protected async rehydratePersistedClaudeLiveUsage(
    claudeGeneration: number,
    claudeTarget: NormalizedClaudeAccountSelectionTarget,
    authPreparation?: ClaudeRuntimeAuthPreparation
  ): Promise<void> {
    if (authPreparation?.usageError || !this.claudeLiveRateLimitsStore.hasBackingFile()) {
      return
    }
    const snapshot = this.lastClaudeAuthSnapshot
    const storageConfigDir = resolveClaudeStorageConfigDir(snapshot)
    if (!snapshot || !storageConfigDir) {
      return
    }
    const hasActiveLive = (now: number): boolean => {
      if (this.liveClaudeUsage?.usageMetadata?.authProvenance !== snapshot.provenance) {
        return false
      }
      const active = withoutResetWindows(this.liveClaudeUsage, now)
      return Boolean(active.session || active.weekly)
    }
    if (hasActiveLive(Date.now())) {
      return
    }
    const persisted = await this.claudeLiveRateLimitsStore.read(
      storageConfigDir,
      snapshot.accountScope
    )
    const now = Date.now()
    if (
      !persisted ||
      claudeGeneration !== this.claudeFetchGeneration ||
      !this.isSameClaudeTarget(claudeTarget, this.claudeFetchTarget) ||
      this.lastClaudeAuthSnapshot?.configDir !== snapshot.configDir ||
      this.lastClaudeAuthSnapshot?.home !== snapshot.home ||
      this.lastClaudeAuthSnapshot?.accountScope !== snapshot.accountScope ||
      hasActiveLive(now)
    ) {
      return
    }
    const rehydrated = toRehydratedClaudeLiveRateLimits(persisted, snapshot)
    const hydrated = withoutResetWindows(
      !rehydrated.planType && snapshot.planType
        ? { ...rehydrated, planType: snapshot.planType }
        : rehydrated,
      now
    )
    if (!hydrated.session && !hydrated.weekly) {
      return
    }
    this.liveClaudeUsage = hydrated
    this.rememberUsageReadingAccount(
      'claude',
      this.claudeFetchTarget,
      snapshot.home,
      snapshot.provenance
    )
  }
}
