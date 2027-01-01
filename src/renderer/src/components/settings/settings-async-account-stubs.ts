// The answers the late-loading account fixtures give: who each CLI is signed in as, the managed and agy
// accounts, and the Claude and Codex rosters. Shared by the fixtures that open these sections.
import { stubBots } from '../../component-fixtures/fixture-bots'
import type { AntigravityAccountState } from '../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import type { ManagedDataAccountsState } from '../../../../shared/agent-accounts/managed-account-types'
import {
  COPILOT_AIC_BUCKET_NAME,
  COPILOT_CHAT_BUCKET_NAME
} from '../../../../shared/agent-usage/rate-limits/copilot-usage-buckets'
import { createEmptyRateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { FIXTURE_TIME, stubApi } from './settings-async-page-fixtures'

const claudeAccount = {
  authMethod: 'subscription-oauth',
  managedAuthRuntime: 'host',
  createdAt: FIXTURE_TIME,
  updatedAt: FIXTURE_TIME,
  lastAuthenticatedAt: FIXTURE_TIME
} as const
const codexAccount = {
  managedHomeRuntime: 'host',
  createdAt: FIXTURE_TIME,
  updatedAt: FIXTURE_TIME,
  lastAuthenticatedAt: FIXTURE_TIME
} as const

/**
 * Who the CLIs are signed in as: Mara, until a test names someone else on the page's root element.
 * Only Mara's Copilot sign-in knows its plan; anyone else's is known from their usage.
 */
function cliUser(): string {
  return document.documentElement.dataset.cliUser ?? 'mara'
}

/** Each CLI's usage of one account, whose every figure is `percent`. */
export function cliUsage(user: string, percent: number, updatedAt: number) {
  const window = { windowMinutes: 43_200, resetsAt: null, resetDescription: 'Jan 1' }
  const reading = { session: null, weekly: null, updatedAt, error: null, status: 'ok' } as const
  const left = { ...window, usedPercent: 100 - percent, resetsAt: FIXTURE_TIME }
  const used = { ...window, usedPercent: percent }
  return {
    copilot: {
      ...reading,
      provider: 'copilot',
      buckets: [COPILOT_AIC_BUCKET_NAME, COPILOT_CHAT_BUCKET_NAME].map((name) => ({
        ...left,
        name
      })),
      planType: user === 'mara' ? 'Max' : 'Business',
      usageMetadata: { authProvenance: `github.com:${user}-dev` }
    },
    cursor: { ...reading, provider: 'cursor', monthly: used, buckets: [{ ...used, name: 'Auto' }] },
    grok: {
      ...reading,
      provider: 'grok',
      weekly: used,
      usageMetadata: { account: { id: user, email: `${user}@example.test` } }
    }
  } satisfies Record<string, ProviderRateLimits>
}

export function stubProviderSignIns(): void {
  let rateLimits = createEmptyRateLimitState(cliUsage('mara', 12, FIXTURE_TIME))
  const refresh = (provider: 'copilot' | 'cursor' | 'grok') => async () => {
    const usage = cliUsage(cliUser(), 34, FIXTURE_TIME + 60_000)
    rateLimits = { ...rateLimits, [provider]: usage[provider] }
    return rateLimits
  }
  stubApi('rateLimits', {
    refreshCopilot: refresh('copilot'),
    refreshCursor: refresh('cursor'),
    refreshGrok: refresh('grok')
  })
  stubApi('copilotAccounts', {
    getStatus: async () => ({
      signedIn: true,
      login: `${cliUser()}-dev`,
      host: 'github.com',
      planType: cliUser() === 'mara' ? 'Max' : null,
      source: 'gh-cli',
      mismatchLogin: null,
      error: null
    })
  })
  stubApi('cursorAccounts', {
    getStatus: async () => ({
      signedIn: true,
      email: `${cliUser()}@example.test`,
      displayName: null,
      credentialSource: 'cli',
      planType: 'Pro',
      tokenFresh: true,
      error: null
    })
  })
  stubApi('grokAccounts', {
    getStatus: async () => ({
      signedIn: true,
      email: `${cliUser()}@example.test`,
      teamId: null,
      tokenFresh: true,
      error: null
    })
  })
}

const googleAccounts: AntigravityAccountState = {
  accounts: [
    {
      id: 'work',
      email: 'mara@example.test',
      subject: 'work',
      authMethod: 'consumer',
      createdAt: FIXTURE_TIME,
      updatedAt: FIXTURE_TIME
    },
    {
      id: 'home',
      email: 'home@example.test',
      subject: 'home',
      authMethod: 'consumer',
      createdAt: FIXTURE_TIME,
      updatedAt: FIXTURE_TIME
    }
  ],
  activeAccountId: 'work',
  currentAccount: {
    email: 'mara@example.test',
    subject: 'work',
    authMethod: 'consumer',
    identityKnown: true
  },
  selectedAccountId: 'work',
  agyInstalled: true,
  chatUsesAgy: true
}

const managedAccounts: ManagedDataAccountsState = {
  accounts: [
    { id: 'm1', label: 'Work', integrations: ['anthropic', 'openai'], createdAt: FIXTURE_TIME },
    { id: 'm2', label: 'Home', integrations: ['openai'], createdAt: FIXTURE_TIME }
  ],
  activeAccountId: 'm1'
}

export function stubAccountCalls(): void {
  stubBots([], undefined, {
    results: {
      'accounts.listData': { opencode: managedAccounts, devin: managedAccounts },
      'accounts.antigravityList': googleAccounts
    }
  })
}

/** Everything the Accounts page reads, answered: sign-ins, managed and agy accounts, and both rosters. */
export function stubAccountsPage(): void {
  stubProviderSignIns()
  stubAccountCalls()
  stubApi('claudeAccounts', {
    list: async () => ({
      accounts: [
        { ...claudeAccount, id: 'c1', email: 'mara@example.test', organizationName: 'Example' },
        { ...claudeAccount, id: 'c2', email: 'build@example.test', organizationName: 'Example' }
      ],
      activeAccountId: 'c1',
      activeAccountIdsByRuntime: { host: 'c1', wsl: {} }
    })
  })
  stubApi('codexAccounts', {
    list: async () => ({
      accounts: [
        {
          ...codexAccount,
          id: 'x1',
          email: 'mara@example.test',
          accountId: 'a1',
          planType: 'pro'
        }
      ],
      activeAccountId: 'x1',
      activeAccountIdsByRuntime: { host: 'x1', wsl: {} }
    })
  })
}
