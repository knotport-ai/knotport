import { homedir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type * as LedgerModule from '../providers/failover/provider-limit-ledger'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { chatSignedIn, listeningProvider } from './listening-provider'

const host = vi.hoisted(() => ({
  claude: false,
  codex: true,
  agy: 'signedIn',
  agents: ['claude', 'antigravity', 'codex'],
  claudeHome: '/managed/claude',
  // The CLAUDE_CONFIG_DIR the Claude check must see, or '' when it must stay unset.
  claudePin: '/managed/claude',
  account: vi.fn(async (agent: string) =>
    agent === 'claude'
      ? { variable: 'CLAUDE_CONFIG_DIR', path: host.claudeHome }
      : { variable: 'TEST_AGENT', path: agent }
  )
}))
// The shared test worker keeps one module cache across files, so a ledger of this file's own keeps
// other suites' recorded limits out.
vi.mock('../providers/failover/provider-limit-ledger', async (original) => {
  const ledger = await original<typeof LedgerModule>()
  return { ...ledger, providerLimitLedger: new ledger.ProviderLimitLedger() }
})
vi.mock('../runtime/rpc/methods/bots-agent-choices', () => ({
  hostBotAgentMenu: async () => ({
    state: 'settled',
    rows: host.agents.map((agent) => ({ kind: 'chat', agent })),
    detection: { detectedIds: host.agents }
  })
}))
vi.mock('../runtime/rpc/methods/accounts/antigravity-chat-backend', () => ({
  hostChatRoute: async () => ({ agy: host.agy })
}))
vi.mock('../runtime/agent-session/launch/structured-agent-launch-support', () => ({
  resolveHostStructuredAgentLaunchEnvironment: async () => ({})
}))
// Exercise status parsing and the selected account binding without launching real providers.
vi.mock('../runtime/agent-session/installation/structured-agent-runtime-metadata', () => ({
  structuredAgentRuntimeMetadata: (agent: 'claude' | 'codex') => ({
    chatProgram: {
      resolve: () => ({
        command: process.execPath,
        prefixArgs: [
          '-e',
          agent === 'claude'
            ? `if ((process.env.CLAUDE_CONFIG_DIR ?? '') !== ${JSON.stringify(host.claudePin)}) process.exit(2)
               if (process.argv.slice(1).join(' ') !== 'auth status --json') process.exit(3)
               console.log(JSON.stringify({loggedIn: ${host.claude}}))`
            : `if (process.env.TEST_AGENT !== '${agent}') process.exit(2)
               if (process.argv.slice(1).join(' ') !== 'login status' || !${host.codex}) process.exit(1)`,
          '--'
        ],
        env: {}
      })
    }
  })
}))

const limits = createEmptyRateLimitState()
const settings = vi.fn(() => ({}))
const claude = { agent: 'claude', launch: { model: 'sonnet' } } as const
const neon = {
  agent: 'antigravity',
  launch: { model: 'gemini-4-neon', options: { effort: 'low' } }
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only settings, account binding and provider health are used by this resolver.
const runtime = {
  requireStore: () => ({ getSettings: settings }),
  resolveStructuredAgentAccountHome: host.account,
  getUsageRateLimits: () => ({ getState: async () => limits })
} as unknown as KnotportRuntimeService

beforeEach(() => {
  Object.assign(host, {
    claude: false,
    codex: true,
    agy: 'signedIn',
    agents: ['claude', 'antigravity', 'codex'],
    claudeHome: '/managed/claude',
    claudePin: '/managed/claude'
  })
  Object.assign(limits, createEmptyRateLimitState())
  settings.mockReturnValue({})
  host.account.mockClear()
})

it('keeps the signed-in target model ahead of the active Listening model', async () => {
  host.claude = true
  expect(await listeningProvider(runtime, 'Gemini 4 Neon', claude)).toEqual(claude)
})
it('skips an installed but unsigned Claude and preserves Neon effort', async () => {
  expect(await listeningProvider(runtime, 'Gemini 4 Neon', claude)).toEqual(neon)
  expect(host.account).toHaveBeenCalledExactlyOnceWith('claude')
  expect(await listeningProvider(runtime, 'Gemini 4 Neon (high)', claude)).toMatchObject({
    agent: 'antigravity',
    launch: { model: 'gemini-4-neon', options: { effort: 'high' } }
  })
})
it('uses the active Codex model when the configured model has disappeared', async () => {
  expect(
    await listeningProvider(runtime, 'Codex · gpt-5.6-sol', {
      agent: 'codex',
      launch: { model: 'retired' }
    })
  ).toEqual({ agent: 'codex', launch: { model: 'gpt-5.6-sol' } })
})
it('falls back to Codex without carrying Claude options or an unknown label into launch', async () => {
  host.agy = 'signedOut'
  expect(await listeningProvider(runtime, 'Gemini 4 Neon', claude)).toEqual({ agent: 'codex' })
  expect(await listeningProvider(runtime, 'unrecognized', claude)).toEqual({ agent: 'codex' })
})
it('prefers the active model over a fallback when the target agent is absent', async () => {
  host.agents = ['antigravity', 'codex']
  expect(await listeningProvider(runtime, 'Gemini 4 Neon', claude)).toEqual(neon)
  host.agents = ['codex']
  expect(await listeningProvider(runtime, 'Gemini 4 Neon', claude)).toEqual({ agent: 'codex' })
})
it('refuses when sign-in is unknown, disabled, or exhausted', async () => {
  host.agy = 'unknown'
  host.claude = true
  settings.mockReturnValue({ disabledTuiAgents: ['claude'] })
  limits.codex = {
    provider: 'codex',
    status: 'ok',
    session: { usedPercent: 100, resetsAt: null, windowMinutes: 300, resetDescription: null },
    weekly: null,
    updatedAt: Date.now(),
    error: null
  }
  expect(await listeningProvider(runtime, 'Gemini 4 Neon', claude)).toBeNull()
  expect(host.account).not.toHaveBeenCalled()
  limits.codex = null
  host.codex = false
  expect(await listeningProvider(runtime, null, claude)).toBeNull()
})
it('checks a default Claude login without pinning its directory, which would move its Keychain login', async () => {
  host.claude = true
  host.claudeHome = join(homedir(), '.claude')
  host.claudePin = ''
  expect(await chatSignedIn(runtime, 'claude')).toBe(true)
  host.claudeHome = '/managed/claude'
  host.claudePin = '/managed/claude'
  expect(await chatSignedIn(runtime, 'claude')).toBe(true)
})
