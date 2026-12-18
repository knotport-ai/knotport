import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMainHttpClient } from '../../../network/http-client'
import { CLAUDE_LIVE_SESSION_USAGE_MESSAGE } from '../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../../shared/agent-accounts/host-system-default-usage'
import { RateLimitService } from '../../service/rate-limit-service'

vi.mock('../../../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: vi.fn(async () => false)
}))
vi.mock('../../../minimax/minimax-api-key-store', () => ({
  hasMiniMaxApiKey: vi.fn(async () => false)
}))
vi.mock('../../../zcode/zcode-plan-api-key-store', () => ({
  hasZcodePlanApiKey: vi.fn(async () => false)
}))
vi.mock('../../../deepseek/deepseek-api-key-store', () => ({
  hasDeepSeekApiKey: vi.fn(async () => false)
}))

const tempDirs: string[] = []

function makeTempStorePath(): { dir: string; filePath: string; configDir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-claude-live-limits-'))
  tempDirs.push(dir)
  return {
    dir,
    filePath: join(dir, 'claude-live-rate-limits.json'),
    configDir: join(dir, 'claude-home')
  }
}

function createService(options: {
  filePath: string
  configDir: string
  envPatch?: Record<string, string>
  provenance?: string
  disabled?: boolean
}): RateLimitService {
  const service = new RateLimitService()
  service.setClaudeLiveRateLimitsFilePath(options.filePath)
  service.setClaudeAuthPreparationResolver(async () => ({
    configDir: options.configDir,
    envPatch: options.envPatch ?? { CLAUDE_CONFIG_DIR: options.configDir },
    provenance: options.provenance ?? 'profile:test-account'
  }))
  service.setProviderUsagePolicyResolver((provider) =>
    provider === 'claude' && !options.disabled ? 'enabled' : 'disabled'
  )
  return service
}

afterEach(() => {
  setMainHttpClient(null)
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Claude statusLine live rate-limit persistence and rehydration', () => {
  it('persists official 5h/7d statusLine readings to private JSON and rehydrates across restart with zero HTTP calls', async () => {
    const fetchSpy = vi.fn()
    setMainHttpClient({ fetch: fetchSpy, proxySession: () => null })
    const { filePath, configDir } = makeTempStorePath()
    const baseNow = Date.parse('2026-12-10T12:00:00Z')
    const fiveHourResetSec = Math.floor((baseNow + 2 * 60 * 60 * 1000) / 1000)
    const sevenDayResetSec = Math.floor((baseNow + 3 * 24 * 60 * 60 * 1000) / 1000)

    vi.useFakeTimers()
    vi.setSystemTime(baseNow)

    const first = createService({ filePath, configDir })
    try {
      const initial = await first.refreshClaudeForTarget()
      expect(initial.claude?.status).toBe('unavailable')
      expect(initial.claude?.error).toBe(CLAUDE_LIVE_SESSION_USAGE_MESSAGE)
      expect(initial.claude?.usageMetadata?.claudeSessionReason).toBe('no-reading')
      expect(initial.claude?.usageMetadata?.claudeLastReading).toBeUndefined()

      first.ingestLiveClaudeRateLimits({
        configDir,
        fiveHour: { used_percentage: 42, resets_at: fiveHourResetSec },
        sevenDay: { used_percentage: 17, resets_at: sevenDayResetSec }
      })
      await first.flushClaudeLiveRateLimitsPersistence()

      const afterIngest = await first.getState()
      expect(afterIngest.claude?.status).toBe('ok')
      expect(afterIngest.claude?.session?.usedPercent).toBe(42)
      expect(afterIngest.claude?.weekly?.usedPercent).toBe(17)
    } finally {
      first.stop()
    }

    const raw = readFileSync(filePath, 'utf-8')
    const persisted = JSON.parse(raw) as {
      version: number
      entries: Record<string, Record<string, unknown>>
    }
    expect(persisted.version).toBe(1)
    const entries = Object.values(persisted.entries)
    expect(entries).toHaveLength(1)
    expect(Object.keys(entries[0]).sort()).toEqual(['configDir', 'session', 'updatedAt', 'weekly'])
    if (process.platform !== 'win32') {
      expect(statSync(filePath).mode & 0o777).toBe(0o600)
    }

    const restarted = createService({ filePath, configDir })
    try {
      const hydrated = await restarted.refreshClaudeForTarget()
      expect(hydrated.claude?.status).toBe('ok')
      expect(hydrated.claude?.session?.usedPercent).toBe(42)
      expect(hydrated.claude?.weekly?.usedPercent).toBe(17)
      expect(hydrated.claude?.usageMetadata?.source).toBe('live-session')
      expect(hydrated.claude?.updatedAt).toBe(baseNow)
    } finally {
      restarted.stop()
    }

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('prunes expired resetsAt windows on rehydration and falls back when all windows have reset', async () => {
    const { filePath, configDir } = makeTempStorePath()
    const baseNow = Date.parse('2026-12-10T12:00:00Z')
    const fiveHourResetSec = Math.floor((baseNow + 5 * 60 * 1000) / 1000)
    const sevenDayResetSec = Math.floor((baseNow + 2 * 24 * 60 * 60 * 1000) / 1000)

    vi.useFakeTimers()
    vi.setSystemTime(baseNow)

    const writer = createService({ filePath, configDir })
    try {
      await writer.refreshClaudeForTarget()
      writer.ingestLiveClaudeRateLimits({
        configDir,
        fiveHour: { used_percentage: 68, resets_at: fiveHourResetSec },
        sevenDay: { used_percentage: 24, resets_at: sevenDayResetSec }
      })
      await writer.flushClaudeLiveRateLimitsPersistence()
    } finally {
      writer.stop()
    }

    // Advance past 5h reset while 7d remains active.
    vi.setSystemTime(baseNow + 10 * 60 * 1000)
    const partialRestart = createService({ filePath, configDir })
    try {
      const state = await partialRestart.refreshClaudeForTarget()
      expect(state.claude?.status).toBe('ok')
      expect(state.claude?.session).toBeNull()
      expect(state.claude?.weekly?.usedPercent).toBe(24)
    } finally {
      partialRestart.stop()
    }

    // Advance past both 5h and 7d resets.
    vi.setSystemTime(baseNow + 3 * 24 * 60 * 60 * 1000)
    const expiredRestart = createService({ filePath, configDir })
    try {
      const state = await expiredRestart.refreshClaudeForTarget()
      expect(state.claude?.status).toBe('unavailable')
      expect(state.claude?.session).toBeNull()
      expect(state.claude?.weekly).toBeNull()
      expect(state.claude?.error).toBe(CLAUDE_LIVE_SESSION_USAGE_MESSAGE)
      expect(state.claude?.usageMetadata?.claudeSessionReason).toBe('expired')
      expect(state.claude?.usageMetadata?.claudeLastReading?.weekly).toEqual({
        observedAt: baseNow,
        resetsAt: sevenDayResetSec * 1000,
        usedPercent: 24
      })
    } finally {
      expiredRestart.stop()
    }
  })

  it('keeps a v1 weekly observation as history across a partial update, reset and restart', async () => {
    const { filePath, configDir } = makeTempStorePath()
    const observedAt = Date.parse('2026-12-15T22:45:46Z')
    const resetsAt = Date.parse('2026-12-17T08:00:00Z')
    const now = resetsAt + 20 * 3600_000
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const weekly = { usedPercent: 37, resetsAt, windowMinutes: 10080, resetDescription: null }
    writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        entries: { [configDir]: { configDir, session: null, weekly, updatedAt: observedAt } }
      })
    )
    const service = createService({ filePath, configDir })
    const history = { observedAt, resetsAt, usedPercent: 37 }
    try {
      for (let i = 0; i < 2; i++) {
        const state = await service.refreshClaudeForTarget()
        expect(state.claude).toMatchObject({
          status: 'unavailable',
          session: null,
          weekly: null,
          usageMetadata: { claudeSessionReason: 'expired', claudeLastReading: { weekly: history } }
        })
      }
      service.ingestLiveClaudeRateLimits({
        configDir,
        fiveHour: { used_percentage: 0, resets_at: (now + 60000) / 1000 },
        sevenDay: null
      })
      const fresh = (await service.getState()).claude
      expect(fresh?.session?.usedPercent).toBe(0)
      expect(fresh?.weekly).toBeNull()
      expect(fresh?.usageMetadata?.claudeLastReading?.weekly).toEqual(history)
      await service.flushClaudeLiveRateLimitsPersistence()
      const changes = vi.fn()
      service.setAccountUsageDeltasEnabled(() => true)
      service.onUsageChange(changes)
      const release = service.addUsageViewer()
      await vi.advanceTimersByTimeAsync(60000)
      release()
      expect(changes).toHaveBeenCalled()
      const expired = (await service.getState()).claude
      expect(expired?.session).toBeNull()
      expect(expired?.usageMetadata?.claudeSessionReason).toBe('expired')
    } finally {
      service.stop()
    }
    const restarted = createService({ filePath, configDir })
    try {
      const state = await restarted.refreshClaudeForTarget()
      expect(state.claude?.usageMetadata?.claudeLastReading).toEqual({
        weekly: history,
        session: { observedAt: now, usedPercent: 0, resetsAt: now + 60000 }
      })
      restarted.setClaudeAuthPreparationResolver(async () => ({
        configDir,
        envPatch: {},
        provenance: 'profile:unavailable',
        usageError: 'Account unavailable'
      }))
      const error = (await restarted.refreshClaudeForTarget()).claude
      expect(error?.status).toBe('error')
      expect(error?.usageMetadata?.claudeSessionReason).toBe('account-error')
      expect(error?.usageMetadata?.claudeLastReading).toBeUndefined()
    } finally {
      restarted.stop()
    }
  })

  it('does not rehydrate persisted readings when Claude usage policy is disabled', async () => {
    const { filePath, configDir } = makeTempStorePath()
    const baseNow = Date.parse('2026-12-10T12:00:00Z')
    const fiveHourResetSec = Math.floor((baseNow + 2 * 60 * 60 * 1000) / 1000)

    vi.useFakeTimers()
    vi.setSystemTime(baseNow)

    const writer = createService({ filePath, configDir })
    try {
      await writer.refreshClaudeForTarget()
      writer.ingestLiveClaudeRateLimits({
        configDir,
        fiveHour: { used_percentage: 33, resets_at: fiveHourResetSec },
        sevenDay: null
      })
      await writer.flushClaudeLiveRateLimitsPersistence()
    } finally {
      writer.stop()
    }

    const disabledService = createService({ filePath, configDir, disabled: true })
    try {
      const state = await disabledService.refreshClaudeForTarget()
      expect(state.claude?.status).toBe('unavailable')
      expect(state.claude?.session).toBeNull()
      expect(state.claude?.error).toBeNull()
    } finally {
      disabledService.stop()
    }
  })

  it('persists and rehydrates System Default readings when CLAUDE_CONFIG_DIR is unset and preserves 0% windows', async () => {
    const { filePath, configDir } = makeTempStorePath()
    const baseNow = Date.parse('2026-12-10T12:00:00Z')
    const sevenDayResetSec = Math.floor((baseNow + 5 * 24 * 60 * 60 * 1000) / 1000)
    const fiveHourResetSec = Math.floor((baseNow + 3 * 60 * 60 * 1000) / 1000)

    vi.useFakeTimers()
    vi.setSystemTime(baseNow)

    const first = createService({
      filePath,
      configDir,
      envPatch: {},
      provenance: 'system'
    })
    try {
      await first.refreshClaudeForTarget()
      first.ingestLiveClaudeRateLimits({
        configDir: null,
        fiveHour: { used_percentage: 0, resets_at: fiveHourResetSec },
        sevenDay: { used_percentage: 5, resets_at: sevenDayResetSec }
      })
      await first.flushClaudeLiveRateLimitsPersistence()

      const live = await first.getState()
      expect(live.claude?.status).toBe('ok')
      expect(live.claude?.session?.usedPercent).toBe(0)
      expect(live.claude?.weekly?.usedPercent).toBe(5)
    } finally {
      first.stop()
    }

    const restarted = createService({
      filePath,
      configDir,
      envPatch: {},
      provenance: 'system'
    })
    try {
      const hydrated = await restarted.refreshClaudeForTarget()
      expect(hydrated.claude?.status).toBe('ok')
      expect(hydrated.claude?.session?.usedPercent).toBe(0)
      expect(hydrated.claude?.weekly?.usedPercent).toBe(5)
    } finally {
      restarted.stop()
    }
  })

  it('scopes persisted readings by folder account identity and rejects cross-account or signed-out rehydration', async () => {
    const { filePath, configDir } = makeTempStorePath()
    mkdirSync(configDir, { recursive: true })
    const stateFile = join(configDir, '.claude.json')
    const writeAccount = (email: string | null, orgUuid: string | null) => {
      writeFileSync(
        stateFile,
        JSON.stringify(
          email
            ? {
                oauthAccount: {
                  emailAddress: email,
                  organizationUuid: orgUuid,
                  organizationRateLimitTier: 'default_claude_max_20x'
                }
              }
            : {}
        )
      )
    }
    const baseNow = Date.parse('2026-12-10T12:00:00Z')
    const sevenDayResetSec = Math.floor((baseNow + 5 * 24 * 60 * 60 * 1000) / 1000)

    vi.useFakeTimers()
    vi.setSystemTime(baseNow)
    writeAccount('alice@example.test', 'org-1')

    const writer = createService({ filePath, configDir })
    try {
      await writer.refreshClaudeForTarget()
      writer.ingestLiveClaudeRateLimits({
        configDir,
        fiveHour: null,
        sevenDay: { used_percentage: 19, resets_at: sevenDayResetSec }
      })
      await writer.flushClaudeLiveRateLimitsPersistence()
    } finally {
      writer.stop()
    }

    const persistedRaw = readFileSync(filePath, 'utf-8')
    expect(persistedRaw).not.toContain('alice@example.test')

    // Same account rehydrates with inferred planType.
    const sameAccount = createService({ filePath, configDir })
    try {
      const state = await sameAccount.refreshClaudeForTarget()
      expect(state.claude?.status).toBe('ok')
      expect(state.claude?.weekly?.usedPercent).toBe(19)
      expect(state.claude?.planType).toBe('max_20x')
      vi.setSystemTime(sevenDayResetSec * 1000)
      const expired = (await sameAccount.getState()).claude
      expect(expired?.usageMetadata?.claudeLastReading?.weekly?.usedPercent).toBe(19)
      expect(expired?.weekly).toBeNull()

      writeAccount('bob@example.test', 'org-2')
      const switched = (await sameAccount.refreshForClaudeAccountChange()).claude
      expect(switched?.usageMetadata?.claudeSessionReason).toBe('no-reading')
      expect(switched?.usageMetadata?.claudeLastReading).toBeUndefined()
      sameAccount.ingestLiveClaudeRateLimits({
        configDir,
        fiveHour: { used_percentage: 6, resets_at: sevenDayResetSec + 300 },
        sevenDay: null
      })
      const other = (await sameAccount.getState()).claude
      expect(other?.session?.usedPercent).toBe(6)
      expect(other?.usageMetadata?.claudeLastReading?.weekly).toBeUndefined()
      await sameAccount.flushClaudeLiveRateLimitsPersistence()
    } finally {
      sameAccount.stop()
    }

    // Switching back must not attach the second login's reading to the first login.
    writeAccount('alice@example.test', 'org-1')
    const otherAccount = createService({ filePath, configDir })
    try {
      const state = await otherAccount.refreshClaudeForTarget()
      expect(state.claude?.usageMetadata?.claudeLastReading).toBeUndefined()
      expect(state.claude?.status).toBe('unavailable')
      expect(state.claude?.weekly).toBeNull()
    } finally {
      otherAccount.stop()
    }

    // Signed-out folder must not inherit Alice's quota.
    writeAccount(null, null)
    const signedOut = createService({ filePath, configDir })
    try {
      const state = await signedOut.refreshClaudeForTarget()
      expect(state.claude?.usageMetadata?.claudeLastReading).toBeUndefined()
      expect(state.claude?.status).toBe('unavailable')
      expect(state.claude?.weekly).toBeNull()
    } finally {
      signedOut.stop()
    }
  })

  it('binds System Default structured rate_limit_event updates to active or inactive slot by host selection', async () => {
    const { filePath, configDir } = makeTempStorePath()
    const baseNow = Date.parse('2026-12-10T12:00:00Z')
    const sevenDayResetSec = Math.floor((baseNow + 5 * 24 * 60 * 60 * 1000) / 1000)

    vi.useFakeTimers()
    vi.setSystemTime(baseNow)

    let selectedOnHost = true
    const service = createService({
      filePath,
      configDir,
      envPatch: {},
      provenance: 'system'
    })
    service.setAccountUsageDeltasEnabled(() => true)
    service.setInactiveClaudeAccountsResolver(() =>
      selectedOnHost ? [] : [{ id: HOST_SYSTEM_DEFAULT_USAGE_IDS.claude }]
    )
    service.setLiveUsageAccountResolver((provider, home) =>
      provider === 'claude' && home === configDir
        ? {
            account: { accountId: null, runtime: 'host', wslDistro: null },
            selectedOnHost,
            credentialRevision: 'rev-1'
          }
        : undefined
    )
    try {
      await service.refreshClaudeForTarget()
      const report = service.bindClaudeRateLimits(configDir, null)
      expect(report).toBeDefined()
      report?.({
        configDir: null,
        paneKey: 'chat-1',
        sessionId: 'sess-1',
        fiveHour: null,
        sevenDay: { used_percentage: 5, resets_at: sevenDayResetSec }
      })
      await service.flushClaudeLiveRateLimitsPersistence()

      const activeState = await service.getState()
      expect(activeState.claude?.status).toBe('ok')
      expect(activeState.claude?.weekly?.usedPercent).toBe(5)
      expect(activeState.claude?.usageMetadata?.authProvenance).toBe('system')

      // Switching selection away routes System Default reports to inactive cache, not active state.
      selectedOnHost = false
      report?.({
        configDir: null,
        paneKey: 'chat-1',
        sessionId: 'sess-1',
        fiveHour: null,
        sevenDay: { used_percentage: 8, resets_at: sevenDayResetSec }
      })
      await service.flushClaudeLiveRateLimitsPersistence()
      const afterSwitch = await service.getState()
      expect(afterSwitch.claude?.weekly?.usedPercent).toBe(5)
      expect(
        afterSwitch.inactiveClaudeAccounts.find((a) => a.rateLimits?.weekly?.usedPercent === 8)
      ).toBeDefined()
    } finally {
      service.stop()
    }
  })
})
