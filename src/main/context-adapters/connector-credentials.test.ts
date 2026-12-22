import type { GhAuthAccount } from '../../shared/github/accounts/auth-types'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GmailContextAdapter, type GmailHttpClient } from './adapters/gmail-context-adapter'
import { ContextVault } from './context-vault'
import type { ContextVaultCredentialRecord } from './context-vault-crypto'
import { removeCopiedHostCredentials } from './context-vault-dedupe'
import { githubHostCredentials } from './github-host-credentials'
import { googleHostCredentials } from './google-host-credentials'
import { linearHostCredentials } from './linear-host-credentials'

let rootDir: string
let vault: ContextVault

beforeEach(async () => {
  rootDir = await mkdtemp(join(tmpdir(), 'knotport-credentials-'))
  vault = new ContextVault({ rootDir, cipher: null, allowPlaintextFallback: true })
})
afterEach(() => rm(rootDir, { recursive: true, force: true }))

const EMAIL = 'me@acme.dev'

async function keep(
  connectorId: string,
  accountId: string,
  tokens: Pick<ContextVaultCredentialRecord, 'accessToken' | 'refreshToken'>
): Promise<void> {
  await vault.saveCredential({
    connectorId,
    accountId,
    accountLabel: accountId,
    refreshToken: null,
    ...tokens,
    grantedScopes: [],
    status: 'connected',
    metadata: {},
    connectedAt: 1,
    updatedAt: 1
  })
}

function googleAccount(accessToken: string, refreshToken = 'refresh-1') {
  return {
    email: EMAIL,
    client: { clientId: 'client', clientSecret: 'secret' },
    refreshToken,
    accessToken,
    expiresAt: 1,
    grantedScopes: ['https://www.googleapis.com/auth/gmail.modify'],
    status: 'connected' as const,
    services: [],
    connectedAt: 1
  }
}

/** This computer's Gmail sign-in, whose access token `renew` replaces. */
function googleHost(options: { signedIn?: boolean } = {}) {
  let accessToken = 'live-1'
  let signedIn = options.signedIn ?? true
  const renew = vi.fn(async () => {
    accessToken = 'live-2'
  })
  const resolver = googleHostCredentials('gmail', {
    accounts: async () => (signedIn ? [{ email: EMAIL, record: googleAccount(accessToken) }] : []),
    defaultAccount: async () => EMAIL,
    accessToken: async () => accessToken,
    record: async () => (signedIn ? googleAccount(accessToken) : null),
    renew,
    disconnect: async () => {
      signedIn = false
    }
  })
  return { resolver, renew }
}

function gmailServer(accepts: string) {
  const seen: string[] = []
  const httpClient: GmailHttpClient = {
    request: async ({ accessToken }) => {
      seen.push(accessToken)
      return accessToken === accepts
        ? { status: 200, json: async () => ({ messages: [] }) }
        : { status: 401, json: async () => ({}) }
    }
  }
  return { httpClient, seen }
}

describe('a connector on this computer’s own sign-in', () => {
  it('uses the live token, not an older copy, and renews one Google refused', async () => {
    await keep('gmail', EMAIL, { accessToken: 'stale-copy' })
    const { resolver, renew } = googleHost()
    const { httpClient, seen } = gmailServer('live-2')
    const adapter = new GmailContextAdapter({ vault, host: { gmail: resolver }, httpClient })

    await expect(adapter.search(EMAIL, { query: '' })).resolves.toEqual([])
    expect(seen).toEqual(['live-1', 'live-2'])
    expect(renew).toHaveBeenCalledOnce()
  })

  it('lists each account once, with no token in the answer', async () => {
    await keep('gmail', EMAIL.toUpperCase(), { accessToken: 'stale-copy' })
    await keep('gmail', 'other@acme.dev', { accessToken: 'typed' })
    const adapter = new GmailContextAdapter({ vault, host: { gmail: googleHost().resolver } })
    const accounts = await adapter.status()
    expect(accounts.map(({ accountId, hostSignIn }) => [accountId, hostSignIn])).toEqual([
      [EMAIL, true],
      ['other@acme.dev', undefined]
    ])
    expect(JSON.stringify(accounts)).not.toMatch(/live-1|refresh-1|stale-copy|typed/)
  })

  it('fails when the sign-in is broken instead of falling back to a copy', async () => {
    await keep('github', 'octocat', { accessToken: 'gho_old' })
    const host = githubHostCredentials({
      readAccounts: async () => [ghLogin('octocat')],
      accountToken: async () => {
        throw new Error('keyring locked')
      }
    })
    const { ConnectorCredentials } = await import('./connector-credentials')
    const credentials = new ConnectorCredentials('github', 'GitHub', vault, { github: host })
    await expect(credentials.token('octocat')).rejects.toThrow('keyring locked')
  })
})

function ghLogin(user: string, active = true): GhAuthAccount {
  return {
    host: 'github.com',
    user,
    active,
    envToken: null,
    source: 'keyring',
    scopes: []
  }
}

describe('clearing copied sign-ins from the vault', () => {
  const github = () =>
    githubHostCredentials({
      readAccounts: async () => [ghLogin('octocat'), ghLogin('work')],
      accountToken: async (user) => `gho_live_${user}`
    })

  it('removes copies, keeps typed tokens and accounts the computer lacks, and can run again', async () => {
    await keep('github', 'OctoCat', { accessToken: 'gho_rotated_since' })
    await keep('github', 'work', { accessToken: 'ghp_typed' })
    await keep('github', 'elsewhere', { accessToken: 'gho_not_on_this_computer' })
    await keep('gmail', EMAIL, { accessToken: 'old', refreshToken: 'refresh-1' })
    await keep('slack', 'T1', { accessToken: 'xoxp-typed' })
    await keep('timneh', 'default', { accessToken: null })
    const host = { github: github(), gmail: googleHost().resolver }

    expect(await removeCopiedHostCredentials(vault, host)).toEqual([
      { connectorId: 'github', accountId: 'OctoCat' },
      { connectorId: 'gmail', accountId: EMAIL }
    ])
    const left = (await vault.listAccounts()).map((record) => record.accountId).sort()
    expect(left).toEqual(['T1', 'default', 'elsewhere', 'work'])
    expect(await removeCopiedHostCredentials(vault, host)).toEqual([])
  })

  it('keeps a Gmail grant of its own, and everything when the computer can’t be read', async () => {
    await keep('gmail', EMAIL, { accessToken: 'own', refreshToken: 'another-grant' })
    await keep('github', 'octocat', { accessToken: 'gho_copy' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const broken = githubHostCredentials({
      readAccounts: async () => {
        throw new Error('gh is missing')
      }
    })
    expect(
      await removeCopiedHostCredentials(vault, { github: broken, gmail: googleHost().resolver })
    ).toEqual([])
    expect(await vault.listAccounts()).toHaveLength(2)
  })

  it('asks nothing of gh when the vault holds no GitHub token', async () => {
    const readAccounts = vi.fn(async () => [])
    await removeCopiedHostCredentials(vault, { github: githubHostCredentials({ readAccounts }) })
    expect(readAccounts).not.toHaveBeenCalled()
  })
})

describe('the host stores', () => {
  it('drops gh’s cached token before retrying, and signs one login out of gh', async () => {
    let accounts = [ghLogin('work', false), ghLogin('octocat')]
    const forgetTokens = vi.fn()
    const host = githubHostCredentials({
      readAccounts: async () => accounts.map((entry) => ({ ...entry, scopes: [] })),
      accountToken: async (user) => `token-of-${user}`,
      forgetTokens,
      logOut: async (user) => {
        accounts = accounts.filter((entry) => entry.user !== user)
      }
    })
    expect((await host.listAccounts()).map((entry) => entry.accountId)).toEqual(['octocat', 'work'])
    await host.resolve('octocat', { force: true })
    expect(forgetTokens).toHaveBeenCalledWith('octocat')

    await expect(host.disconnect('octocat', { revoke: true })).rejects.toThrow(/settings/)
    await host.disconnect('octocat', { revoke: false })
    expect((await host.listAccounts()).map((entry) => entry.accountId)).toEqual(['work'])
    await expect(host.resolve('octocat')).rejects.toThrow(/not signed in/)
  })

  it('leaves a GitHub token from the environment to whoever set it', async () => {
    const host = githubHostCredentials({
      readAccounts: async () => [
        { ...ghLogin('ci'), scopes: [], source: 'env', envToken: 'GH_TOKEN' }
      ],
      env: { GH_TOKEN: 'from-env' }
    })
    await expect(host.resolve('ci')).resolves.toBe('from-env')
    await expect(host.disconnect('ci', { revoke: false })).rejects.toThrow(/GH_TOKEN/)
  })

  it('names Linear workspaces as the vault did and renews a refused login', async () => {
    const forget = vi.fn(async () => undefined)
    const host = linearHostCredentials({
      readWorkspaces: async () => ({
        activeWorkspaceId: 'w1',
        workspaces: [
          {
            id: 'w1',
            organizationId: 'o1',
            organizationName: 'Acme',
            organizationUrlKey: 'acme',
            displayName: 'Me',
            email: null
          }
        ]
      }),
      credential: async () => ({
        accessToken: 'login-1',
        reauthorize: async () => 'Bearer login-2'
      }),
      forget
    })
    expect(await host.listAccounts()).toMatchObject([{ accountId: 'acme', accountLabel: 'Acme' }])
    expect(await host.resolve('acme')).toBe('login-1')
    expect(await host.resolve('acme', { force: true })).toBe('login-2')
    await host.disconnect('acme', { revoke: false })
    expect(forget).toHaveBeenCalledWith('w1')
  })
})
