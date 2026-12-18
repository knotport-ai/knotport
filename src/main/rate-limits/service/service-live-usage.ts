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
import {
  liveUsageHomeKey,
  type LiveUsageAccountResolver
} from '../../providers/accounts/provider-live-usage-accounts'
import type { ClaudeRuntimeAuthPreparation } from '../../claude-accounts/runtime-auth/runtime-auth-types'
import type { NormalizedClaudeAccountSelectionTarget } from '../../claude-accounts/selection/runtime-selection'
import {
  mergeClaudeReadings,
  currentClaudeReading,
  scheduleNextClaudeReset,
  toRehydratedClaudeLiveRateLimits
} from './service-claude-readings'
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
      snapshot.usageError ||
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
    const cached = cacheId ? this.inactiveClaudeCache.get(cacheId) : this.liveClaudeUsage
    const previous =
      cached?.usageMetadata?.authProvenance === snapshot.provenance &&
      (!slot ||
        isSameUsageSlot(
          cached.usageMetadata.readingAccount ?? cached.usageMetadata.attemptedAccount,
          slot.account
        ))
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
    const readingAccount = snapshot.readingAccount ?? inherited?.usageMetadata?.readingAccount
    const planType = inherited?.planType ?? snapshot.planType ?? undefined
    const claudeLastReading = mergeClaudeReadings(
      previous?.usageMetadata?.claudeLastReading,
      freshSession,
      freshWeekly,
      now
    )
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
      fableWeekly: inherited?.fableWeekly ?? null,
      extraUsage: inherited?.extraUsage ?? null,
      ...(planType ? { planType } : {}),
      updatedAt: now,
      error: null,
      status: 'ok',
      usageMetadata: {
        claudeLastReading,
        source: 'live-session',
        lastSuccessfulSource: 'live-session',
        credentialSource: previous?.usageMetadata?.credentialSource,
        retryAtMs: previous?.usageMetadata?.retryAtMs,
        authProvenance: snapshot.provenance,
        ...(readingAccount ? { readingAccount } : {})
      }
    }
    if (cacheId === null) {
      this.liveClaudeUsage = nextLimits
      this.rememberUsageReadingAccount(
        'claude',
        this.claudeFetchTarget,
        snapshot.home,
        snapshot.provenance
      )
    }
    if (storageConfigDir && (session || weekly)) {
      void this.claudeLiveRateLimitsStore
        .record(
          {
            configDir: storageConfigDir,
            session,
            weekly,
            updatedAt: now,
            ...(nextLimits.planType ? { planType: nextLimits.planType } : {}),
            ...(snapshot.accountScope ? { accountScope: snapshot.accountScope } : {})
          },
          claudeLastReading
        )
        .catch((error: unknown) => {
          console.warn('[rate-limits] Failed to persist Claude statusLine rate limits:', error)
        })
    }
    this.applyClaudeUsage(nextLimits, cacheId)
    this.scheduleClaudeReset()
  }

  private claudeResetTimer?: ReturnType<typeof setTimeout>

  protected clearClaudeResetTimer(): void {
    clearTimeout(this.claudeResetTimer)
    this.claudeResetTimer = undefined
  }

  protected scheduleClaudeReset(): void {
    this.clearClaudeResetTimer()
    if (!this.publicationStopped && (this.mainWindow || this.usageViewers)) {
      this.claudeResetTimer = scheduleNextClaudeReset(
        [this.liveClaudeUsage, ...this.inactiveClaudeCache.values()],
        () => {
          this.expireClaudeReadings()
          this.scheduleClaudeReset()
        }
      )
    }
  }

  protected expireClaudeReadings(): void {
    const now = Date.now()
    if (this.liveClaudeUsage) {
      this.liveClaudeUsage = currentClaudeReading(this.liveClaudeUsage, now)
    }
    const expire = (reading: ProviderRateLimits, id: string | null) => {
      const current = currentClaudeReading(reading, now)
      if (current !== reading) {
        this.applyClaudeUsage(current, id)
      }
    }
    if (this.state.claude) {
      expire(this.state.claude, null)
    }
    this.inactiveClaudeCache.forEach(expire)
  }

  private applyClaudeUsage(rateLimits: ProviderRateLimits, accountId: string | null): void {
    if (accountId !== null) {
      this.inactiveClaudeCache.set(accountId, rateLimits)
    } else {
      this.activeFailureStreakByProvider.claude = 0
      this.state = { ...this.state, claude: rateLimits }
    }
    const isFetching = accountId !== null && this.inactiveClaudeFetching.has(accountId)
    this.publishAccountUsage(
      { provider: 'claude', accountId, rateLimits, isFetching },
      accountId === null
    )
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
    // The in-memory observation also owns its history after a reset.
    if (this.liveClaudeUsage) {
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
      this.lastClaudeAuthSnapshot !== snapshot ||
      this.liveClaudeUsage
    ) {
      return
    }
    this.liveClaudeUsage = toRehydratedClaudeLiveRateLimits(persisted, snapshot, now)
    this.scheduleClaudeReset()
    this.rememberUsageReadingAccount(
      'claude',
      this.claudeFetchTarget,
      snapshot.home,
      snapshot.provenance
    )
  }
}
