import type { GhAuthAccount } from '../../shared/github/accounts/auth-types'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import { diagnoseGhAuth } from '../github/accounts/auth-diagnose'
import {
  invalidateGhAccountTokenCache,
  resolveGhAccountToken
} from '../github/accounts/gh-account-token'
import { sameAccount, type HostCredentialResolver } from './host-credential-resolver'

const GITHUB_HOST = 'github.com'
// `gh auth status` asks GitHub about every login, so a settings page's reads share one answer.
const ACCOUNTS_TTL_MS = 30_000

export type GitHubHostDeps = {
  readAccounts: () => Promise<readonly GhAuthAccount[]>
  accountToken: (user: string) => Promise<string>
  /** gh's active login, for a gh too old to name one. */
  activeToken: () => Promise<string>
  forgetTokens: (user: string) => void
  logOut: (user: string) => Promise<void>
  env: NodeJS.ProcessEnv
  now: () => number
}

const defaultDeps: GitHubHostDeps = {
  readAccounts: async () => (await diagnoseGhAuth(GITHUB_HOST)).accounts,
  accountToken: (user) => resolveGhAccountToken({ host: GITHUB_HOST, user }),
  activeToken: async () => {
    const { stdout } = await ghExecFileAsync(['auth', 'token', '--hostname', GITHUB_HOST], {
      timeout: 8_000,
      idempotent: true
    })
    return stdout.trim()
  },
  forgetTokens: (user) => invalidateGhAccountTokenCache({ host: GITHUB_HOST, user }),
  logOut: async (user) => {
    await ghExecFileAsync(['auth', 'logout', '--hostname', GITHUB_HOST, '--user', user], {
      timeout: 15_000
    })
  },
  env: process.env,
  now: Date.now
}

function hasCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === code)
}

export function githubHostCredentials(
  overrides: Partial<GitHubHostDeps> = {}
): HostCredentialResolver {
  const deps = { ...defaultDeps, ...overrides }
  let read: { at: number; accounts: Promise<readonly GhAuthAccount[]> } | null = null

  const accounts = (): Promise<readonly GhAuthAccount[]> => {
    if (!read || deps.now() - read.at > ACCOUNTS_TTL_MS) {
      const entry = {
        at: deps.now(),
        accounts: deps
          .readAccounts()
          .then((all) =>
            all
              .filter((account) => account.host.toLowerCase() === GITHUB_HOST)
              .sort((a, b) => Number(b.active) - Number(a.active))
          )
      }
      read = entry
      entry.accounts.catch(() => {
        read = read === entry ? null : read
      })
    }
    return read.accounts
  }
  const accountOf = async (accountId: string): Promise<GhAuthAccount> => {
    const account = (await accounts()).find((entry) => sameAccount(entry.user, accountId))
    if (!account) {
      throw new Error(`GitHub account "${accountId}" is not signed in to gh on this computer.`)
    }
    return account
  }
  const resolve: HostCredentialResolver['resolve'] = async (accountId, options) => {
    const account = await accountOf(accountId)
    if (account.envToken) {
      const token = deps.env[account.envToken]?.trim()
      if (!token) {
        throw new Error(`${account.envToken} no longer holds a GitHub token.`)
      }
      return token
    }
    if (options?.force) {
      deps.forgetTokens(account.user)
    }
    try {
      return await deps.accountToken(account.user)
    } catch (error) {
      if (account.active && hasCode(error, 'gh_multi_account_unsupported')) {
        const token = await deps.activeToken()
        if (token) {
          return token
        }
      }
      throw error
    }
  }

  return {
    listAccounts: async () =>
      (await accounts()).map((account) => ({
        accountId: account.user,
        accountLabel: `@${account.user}`,
        status: 'connected' as const
      })),
    resolve,
    disconnect: async (accountId, { revoke }) => {
      if (revoke) {
        throw new Error(
          'gh cannot end its access at GitHub. Revoke GitHub CLI at https://github.com/settings/applications.'
        )
      }
      const account = await accountOf(accountId)
      if (account.envToken) {
        throw new Error(
          `This GitHub account comes from ${account.envToken} in Knotport's environment. Remove it there.`
        )
      }
      await deps.logOut(account.user)
      deps.forgetTokens(account.user)
      read = null
    },
    // gh's own logins are `gho_` tokens nobody types; a personal token is a copy only when gh has it.
    isCopy: async (accountId, record) =>
      record.accessToken?.startsWith('gho_') === true ||
      (await resolve(accountId).catch(() => null)) === record.accessToken
  }
}
