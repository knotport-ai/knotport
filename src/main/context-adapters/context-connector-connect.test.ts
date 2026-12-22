import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContextAdapterRegistry } from './context-adapter-registry'
import { ContextApprovalQueue } from './context-approval-queue'
import { ContextDispatcher } from './context-dispatcher'
import { ContextIndexDb } from './context-index-db'
import { ContextVault } from './context-vault'
import {
  NO_HOST_CREDENTIALS,
  type HostCredentialResolver,
  type HostCredentials
} from './host-credential-resolver'
import type { ContextAdapterRuntime } from './context-adapter-runtime'
import { connectContextConnector } from './context-connector-connect'
import type { FetchLike } from './context-connector-verifiers'
import { GitHubContextAdapter } from './adapters/github-context-adapter'
import { GmailContextAdapter } from './adapters/gmail-context-adapter'
import { LinearContextAdapter } from './adapters/linear-context-adapter'
import { SlackContextAdapter } from './adapters/slack-context-adapter'
import { TimnehContextAdapter, type TimnehLocalDetector } from './adapters/timneh-context-adapter'

function createTestRuntime(options: {
  vaultRootDir: string
  timnehDetectLocal?: TimnehLocalDetector
  host?: HostCredentials
}): ContextAdapterRuntime {
  const host = options.host ?? NO_HOST_CREDENTIALS
  const vault = new ContextVault({
    rootDir: options.vaultRootDir,
    cipher: null,
    allowPlaintextFallback: true
  })
  const indexDb = new ContextIndexDb(':memory:')
  const registry = new ContextAdapterRegistry(indexDb, vault, host)
  const gmailAdapter = new GmailContextAdapter({ vault, host })
  const githubAdapter = new GitHubContextAdapter({ vault, host })
  const linearAdapter = new LinearContextAdapter({ vault, host })
  const slackAdapter = new SlackContextAdapter({ vault })
  const timnehAdapter = new TimnehContextAdapter({
    vault,
    detectLocal: options.timnehDetectLocal
  })
  registry.register(gmailAdapter)
  registry.register(githubAdapter)
  registry.register(linearAdapter)
  registry.register(slackAdapter)
  registry.register(timnehAdapter)
  const approvalQueue = new ContextApprovalQueue({ indexDb, registry })
  const dispatcher = new ContextDispatcher(indexDb, registry, approvalQueue)
  return {
    vault,
    host,
    indexDb,
    registry,
    approvalQueue,
    dispatcher,
    gmailAdapter,
    githubAdapter,
    linearAdapter,
    slackAdapter,
    timnehAdapter
  }
}

function signedIn(...accountIds: string[]): HostCredentialResolver {
  const accounts = new Set(accountIds)
  return {
    listAccounts: async () =>
      [...accounts].map((accountId) => ({
        accountId,
        accountLabel: `@${accountId}`,
        status: 'connected'
      })),
    resolve: async () => 'host-token',
    disconnect: async (accountId) => void accounts.delete(accountId),
    isCopy: async () => true
  }
}

describe('connectContextConnector', () => {
  let tempDir: string
  let runtime: ContextAdapterRuntime

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'knotport-ctx-connect-'))
    runtime = createTestRuntime({
      vaultRootDir: join(tempDir, 'vault'),
      timnehDetectLocal: async (nodePath) => {
        if (nodePath === '/invalid/path') {
          return { available: false }
        }
        return {
          available: true,
          nodePath: nodePath ?? join(tempDir, '.timneh'),
          label: nodePath ?? 'Local memory node (~/.timneh)'
        }
      }
    })
  })

  afterEach(async () => {
    runtime.indexDb.close()
    await rm(tempDir, { recursive: true, force: true })
  })

  it('connects Timneh locally in one click, persists to vault, and cleans up on disconnect', async () => {
    const result = await connectContextConnector(runtime, {
      connectorId: 'timneh',
      mode: 'auto'
    })

    expect(result.status).toBe('connected')
    if (result.status !== 'connected') {
      return
    }
    expect(result.connection.connectorId).toBe('timneh')
    expect(result.connection.accountId).toBe('default')
    expect(result.connection.status).toBe('connected')
    expect(JSON.stringify(result)).not.toContain('accessToken')

    const stored = await runtime.vault.getCredential('timneh', 'default')
    expect(stored?.status).toBe('connected')

    await runtime.registry.disconnectAccount('timneh', 'default')
    expect(await runtime.vault.getCredential('timneh', 'default')).toBeNull()
    expect(await runtime.registry.listConnections()).toHaveLength(0)
  })

  it('returns needs_credentials for Timneh auto mode when local node is absent', async () => {
    runtime.indexDb.close()
    runtime = createTestRuntime({
      vaultRootDir: join(tempDir, 'vault-absent'),
      timnehDetectLocal: async () => ({ available: false })
    })

    const result = await connectContextConnector(runtime, {
      connectorId: 'timneh',
      mode: 'auto'
    })

    expect(result.status).toBe('needs_credentials')
    if (result.status === 'needs_credentials') {
      expect(result.connectorId).toBe('timneh')
      expect(result.oauthAvailable).toBe(false)
    }
  })

  it('connects GitHub with PAT, stores token in vault, and never leaks token in result', async () => {
    const secretToken = 'ghp_super_secret_test_token_123'
    const httpFetch: FetchLike = async (url, init) => {
      expect(url).toBe('https://api.github.com/user')
      expect(init.headers.Authorization).toBe(`Bearer ${secretToken}`)
      return {
        status: 200,
        json: async () => ({ login: 'octocat', name: 'Octo Cat' })
      }
    }

    const result = await connectContextConnector(
      runtime,
      {
        connectorId: 'github',
        mode: 'token',
        accessToken: secretToken,
        skipInitialSync: true
      },
      { httpFetch }
    )

    expect(result.status).toBe('connected')
    if (result.status !== 'connected') {
      return
    }
    expect(result.connection.accountId).toBe('octocat')
    expect(result.connection.accountLabel).toBe('Octo Cat (@octocat)')
    expect(JSON.stringify(result)).not.toContain(secretToken)

    const stored = await runtime.vault.getCredential('github', 'octocat')
    expect(stored?.accessToken).toBe(secretToken)
  })

  it('refers to the sign-in this computer already has and stores nothing', async () => {
    runtime.indexDb.close()
    runtime = createTestRuntime({
      vaultRootDir: join(tempDir, 'vault-host'),
      host: { github: signedIn('devuser'), gmail: signedIn('me@acme.dev') }
    })
    const github = await connectContextConnector(runtime, {
      connectorId: 'github',
      mode: 'auto',
      skipInitialSync: true
    })
    expect(github).toMatchObject({
      status: 'connected',
      connection: { accountId: 'devuser', hostSignIn: true }
    })

    // Typing a token for an account the computer has adds no second copy either.
    const gmail = await connectContextConnector(
      runtime,
      { connectorId: 'gmail', mode: 'token', accessToken: 'ya29_typed', skipInitialSync: true },
      {
        httpFetch: async () => ({
          status: 200,
          json: async () => ({ emailAddress: 'Me@Acme.dev' })
        })
      }
    )
    expect(gmail).toMatchObject({ connection: { accountId: 'me@acme.dev', hostSignIn: true } })
    expect(await runtime.vault.listAccounts()).toEqual([])
  })

  it('signs a host account out only for a caller that says so', async () => {
    runtime.indexDb.close()
    runtime = createTestRuntime({
      vaultRootDir: join(tempDir, 'vault-sign-out'),
      host: { github: signedIn('devuser') }
    })
    await expect(runtime.registry.disconnectAccount('github', 'devuser')).rejects.toThrow(
      /shared by every bot/
    )
    expect(await runtime.registry.listConnections()).toHaveLength(1)

    await runtime.registry.disconnectAccount('github', 'devuser', 'this_computer')
    expect(await runtime.registry.listConnections()).toEqual([])
    await expect(runtime.githubAdapter.search('devuser', { query: '' })).rejects.toThrow(
      'is not connected'
    )
  })

  it('connects Linear with API key and stores credential in vault without leaking', async () => {
    const apiKey = 'lin_api_secret_789'
    const httpFetch: FetchLike = async (_url, init) => {
      expect(init.headers.Authorization).toBe(apiKey)
      return {
        status: 200,
        json: async () => ({
          data: {
            viewer: { id: 'usr_1', name: 'Alex', email: 'alex@acme.dev' },
            organization: { id: 'org_1', name: 'Acme Eng', urlKey: 'acme-eng' }
          }
        })
      }
    }

    const result = await connectContextConnector(
      runtime,
      {
        connectorId: 'linear',
        mode: 'token',
        accessToken: apiKey,
        skipInitialSync: true
      },
      { httpFetch }
    )

    expect(result.status).toBe('connected')
    if (result.status !== 'connected') {
      return
    }
    expect(result.connection.accountId).toBe('acme-eng')
    expect(result.connection.accountLabel).toBe('Acme Eng')
    expect(JSON.stringify(result)).not.toContain(apiKey)

    const stored = await runtime.vault.getCredential('linear', 'acme-eng')
    expect(stored?.accessToken).toBe(apiKey)
  })

  it('connects Gmail via OAuth token with refresh token and starts OAuth when configured', async () => {
    const oauthResult = await connectContextConnector(
      runtime,
      { connectorId: 'gmail', mode: 'oauth' },
      {
        startGoogleOAuth: async () => ({
          flowId: 'flow-123',
          authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth'
        })
      }
    )
    expect(oauthResult.status).toBe('oauth_started')

    const accessToken = 'ya29_gmail_secret_token'
    const refreshToken = '1//gmail_refresh_secret'
    const tokenResult = await connectContextConnector(
      runtime,
      {
        connectorId: 'gmail',
        mode: 'token',
        accessToken,
        refreshToken,
        skipInitialSync: true
      },
      {
        httpFetch: async () => ({
          status: 200,
          json: async () => ({ emailAddress: 'alex@acme.dev' })
        })
      }
    )

    expect(tokenResult.status).toBe('connected')
    if (tokenResult.status !== 'connected') {
      return
    }
    expect(tokenResult.connection.accountId).toBe('alex@acme.dev')
    expect(JSON.stringify(tokenResult)).not.toContain(accessToken)
    expect(JSON.stringify(tokenResult)).not.toContain(refreshToken)

    const stored = await runtime.vault.getCredential('gmail', 'alex@acme.dev')
    expect(stored?.accessToken).toBe(accessToken)
    expect(stored?.refreshToken).toBe(refreshToken)
  })

  it('connects Slack via OAuth token, validates auth.test, and never leaks token', async () => {
    const slackToken = 'xoxp-slack-secret-token'
    const result = await connectContextConnector(
      runtime,
      {
        connectorId: 'slack',
        mode: 'token',
        accessToken: slackToken,
        skipInitialSync: true
      },
      {
        httpFetch: async () => ({
          status: 200,
          json: async () => ({
            ok: true,
            team_id: 'T12345',
            team: 'Acme',
            user_id: 'U99',
            user: 'alex'
          })
        })
      }
    )

    expect(result.status).toBe('connected')
    if (result.status !== 'connected') {
      return
    }
    expect(result.connection.accountId).toBe('T12345')
    expect(result.connection.accountLabel).toBe('Acme (@alex)')
    expect(JSON.stringify(result)).not.toContain(slackToken)
  })

  it.each(['google_calendar', 'google_drive'] as const)(
    'rejects unsupported manual enrollment for %s without storing credentials',
    async (connectorId) => {
      await expect(
        connectContextConnector(runtime, { connectorId, mode: 'token' })
      ).rejects.toThrow(`Unsupported context connector: ${connectorId}`)
      expect(await runtime.vault.listAccounts()).toHaveLength(0)
    }
  )

  it('rejects invalid or empty tokens without writing to vault', async () => {
    await expect(
      connectContextConnector(runtime, {
        connectorId: 'slack',
        mode: 'token',
        accessToken: ''
      })
    ).rejects.toThrow('Slack OAuth token is required.')

    await expect(
      connectContextConnector(
        runtime,
        {
          connectorId: 'github',
          mode: 'token',
          accessToken: 'ghp_bad_token',
          skipInitialSync: true
        },
        {
          httpFetch: async () => ({
            status: 401,
            json: async () => ({ message: 'Bad credentials' })
          })
        }
      )
    ).rejects.toThrow('GitHub token verification failed (HTTP 401)')

    expect(await runtime.vault.listAccounts()).toHaveLength(0)
  })
})
