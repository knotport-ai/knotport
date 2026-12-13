import { expect, it, vi } from 'vitest'
import { fetchCodexRateLimits } from '../providers/codex/codex-fetcher'
import { RateLimitService } from './rate-limit-service'

vi.mock('../providers/grok/grok-auth', () => ({
  readGrokAuthSession: () => ({ status: 'missing' })
}))
vi.mock('../providers/codex/codex-fetcher', () => ({ fetchCodexRateLimits: vi.fn() }))
vi.mock('../../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: async () => false
}))
vi.mock('../../minimax/minimax-api-key-store', () => ({ hasMiniMaxApiKey: async () => false }))
vi.mock('../../zcode/zcode-plan-api-key-store', () => ({ hasZcodePlanApiKey: async () => false }))

// Guard the cancelled-roster scan from #53525.
it.each([100, 1000])(
  'stops cancelled inactive previews without rescanning a roster of %i',
  async (size) => {
    const service = new RateLimitService()
    let enabled = true
    service.setProviderUsagePolicyResolver(() => (enabled ? 'enabled' : 'disabled'))

    const codexStarted = Promise.withResolvers<void>()
    const codexHome = Promise.withResolvers<{ kind: 'ready'; managedHomePath: string }>()
    const resolveHome = () => {
      codexStarted.resolve()
      return codexHome.promise
    }
    const codexAccounts = Array.from({ length: size }, (_, index) => ({
      id: String(index),
      resolveHome
    }))
    const codexRoster = vi.fn(() => codexAccounts)
    service.setInactiveCodexAccountsResolver(codexRoster)

    const pending = service.fetchInactiveCodexAccountsOnOpen()
    await codexStarted.promise
    enabled = false
    service.reconcileProviderUsage()
    codexRoster.mockClear()
    vi.mocked(fetchCodexRateLimits).mockClear()
    codexHome.resolve({ kind: 'ready', managedHomePath: '/unused' })
    await pending

    expect(codexRoster).not.toHaveBeenCalled()
    expect(fetchCodexRateLimits).not.toHaveBeenCalled()
    expect(await service.getState()).toMatchObject({
      inactiveClaudeAccounts: [],
      inactiveCodexAccounts: []
    })
  }
)
