import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConnectorGrantRefusal,
  externalClientPrincipalKey
} from '../context-adapters/connector-grant-store'
import { seedExternalClientGrants } from '../context-adapters/external-client-grants'
import { ContextIndexDb } from '../context-adapters/context-index-db'
import {
  evaluateLiveConnectorPermission,
  externalClientPolicyInput
} from '../context-adapters/live-connector-policy-gate'
import { EgressProxyContextVaultBridge } from '../security/egress-proxy-context-vault'
import type { KnotportEgressProxyDaemon } from '../security/egress-proxy-daemon'
import { mintHubToken } from './external-client-store'

let db: ContextIndexDb
beforeEach(() => {
  db = new ContextIndexDb(':memory:')
})
afterEach(() => db.close())

const attach = () =>
  db.externalClients.create({ agent: 'claude', label: 'Claude Code', transport: 'stdio' })

describe('ExternalClientStore', () => {
  it('knows a client by its token until it is rotated or removed, and stores only a hash', () => {
    const { client, token } = attach()
    expect(token).toMatch(new RegExp(`^kp_mcp_v1\\.${client.id}\\.[\\w-]{43}$`))
    expect(db.externalClients.authenticate(token)?.id).toBe(client.id)
    expect(JSON.stringify(db.externalClients.list())).not.toContain(token.split('.')[2])
    for (const wrong of ['', 'kp_mcp_v1.', `${token}x`, `kp_mcp_v1.${client.id}.nope`]) {
      expect(db.externalClients.authenticate(wrong)).toBeNull()
    }
    const next = mintHubToken(client.id)
    db.externalClients.setToken(client.id, next)
    expect(db.externalClients.authenticate(next)?.id).toBe(client.id)
    expect(db.externalClients.authenticate(token)).toBeNull()
    db.externalClients.revoke(client.id)
    expect(db.externalClients.authenticate(next)).toBeNull()
    expect(db.externalClients.list()).toEqual([])
  })

  it('notes when a client was last here at most once a minute', () => {
    const { client } = attach()
    const lastSeen = () => db.externalClients.get(client.id)?.lastSeenAt
    db.externalClients.seen(client, 1_000_000)
    db.externalClients.seen(db.externalClients.get(client.id)!, 1_030_000)
    expect(lastSeen()).toBe(1_000_000)
    db.externalClients.seen(db.externalClients.get(client.id)!, 1_060_000)
    expect(lastSeen()).toBe(1_060_000)
  })
})

describe('what an external client is granted', () => {
  const decide = (operation: 'read' | 'write', connector: string, id: string) =>
    evaluateLiveConnectorPermission(
      externalClientPolicyInput(
        { id, label: 'Claude Code' },
        {
          connector,
          operation,
          actionKind: 'github.createIssue',
          ...(connector === 'github' ? { targetRepo: 'owner/repo' } : {}),
          replay: { method: 'github.createIssue', params: { title: 'Bug' } },
          contextRuntime: { indexDb: db }
        }
      )
    )

  it('starts reading and asking, stands aside for the agent’s own server, and has nothing else', () => {
    const { client } = attach()
    seedExternalClientGrants(db.grants, client.id, ['gmail', 'github', 'host_mcp'], {
      gmail: { to: { kind: 'claude-cloud', name: 'claude.ai Gmail' }, managed: false }
    })
    const key = externalClientPrincipalKey(client.id)
    expect(db.grants.find(key, 'gmail')).toMatchObject({
      mode: 'off',
      scope: { yieldedTo: 'claude.ai Gmail' }
    })
    expect(db.grants.find(key, 'github')).toMatchObject({ mode: 'ask_on_write', scope: {} })
    expect(db.grants.find(key, 'host_mcp')?.mode).toBe('off')
    expect(db.grants.listByPrincipalType('external_client')).toHaveLength(3)
    expect(db.grants.listForConnector('github').map((row) => row.principalKey)).toEqual([key])
    expect(decide('read', 'github', client.id).allowed).toBe(true)
    expect(decide('read', 'linear', client.id)).toMatchObject({ reason: 'connector_off' })
    expect(decide('write', 'github', client.id)).toMatchObject({
      decision: 'requires_approval',
      approvalRequest: { principalType: 'external_client', requesterLabel: 'Claude Code' }
    })
    db.grants.setOwnerMode(key, 'github', 'read')
    expect(decide('write', 'github', client.id)).toMatchObject({ reason: 'write_forbidden' })
  })

  it('never writes to GitHub unasked without a repository list, even with the row forced in', () => {
    const { client } = attach()
    const key = externalClientPrincipalKey(client.id)
    expect(() => db.grants.setOwnerMode(key, 'github', 'auto_write')).toThrow(ConnectorGrantRefusal)
    db.grants.put(key, 'github', { mode: 'auto_write', principalType: 'external_client' })
    expect(decide('write', 'github', client.id)).toMatchObject({
      reason: 'repo_not_allowed',
      needsRepoAllowlist: true
    })
    db.grants.setOwnerMode(key, 'github', 'auto_write', { allowedRepos: ['Owner/Repo'] })
    expect(decide('write', 'github', client.id).allowed).toBe(true)
  })

  it('is never handed a raw credential, whatever its mode', async () => {
    const principal = externalClientPrincipalKey(attach().client.id)
    db.grants.setOwnerMode(principal, 'linear', 'auto_write')
    const registered: unknown[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the bridge reads these members only.
    const daemon = {
      isRunning: () => true,
      getProxyEnv: () => ({}),
      registerSecretRule: async (rule: unknown) => {
        registered.push(rule)
        return { ok: true }
      },
      allowDomain: async () => undefined
    } as unknown as KnotportEgressProxyDaemon
    const bridge = new EgressProxyContextVaultBridge({
      daemon,
      getBotPermissions: (id) => db.getBotPermissions(id)
    })
    const answer = await bridge.brokerBotCredentials({
      botId: principal,
      permittedConnectors: ['linear', 'gmail']
    })
    expect(answer).toMatchObject({ descriptors: [], placeholdersByConnector: {} })
    expect(registered).toEqual([])
  })
})
