// Grants for the signed-in account: list and read them, and the one-click Connect. Connect takes an
// active grant, exchanges a short-lived bearer (memory only), installs a pull grant's pinned files
// after checking every SHA-256, registers an invoke grant's sandboxed runtime binding, and records
// which Bot or workspace it serves. Pause, resume and revoke reach the server first, then tear the
// local binding down; a revoke also removes what was installed.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  GrantRole,
  NetworkGrant,
  NetworkGrantPage
} from '../../shared/network/network-grant-wire'
import type { SyncAuth } from '../people/people-sync-client'
import { createNetworkArtifactClient } from './network-artifact-client'
import { createNetworkGrantClient, type GrantListQuery } from './network-grant-client'
import {
  installGrantArtifact,
  removeGrantArtifact,
  type GrantInstallation
} from './network-grant-install'
import {
  GrantAccessStoppedError,
  GrantRuntimeRegistry,
  type GrantInvocationResult
} from './network-grant-runtime'
import type { UcpAuditRecord } from './resource-data-sandbox-proxy'

export type GrantTarget = { kind: 'bot'; botId: string } | { kind: 'workspace'; path: string }

export type GrantConnection = {
  grantId: string
  resourceId: string
  manifestDigest: string
  accessMode: NetworkGrant['access_mode']
  target: GrantTarget | null
  installPath: string | null
  connectedAt: string
}

export type GrantConnectResult = {
  grant: NetworkGrant
  connection: GrantConnection
  installation: GrantInstallation | null
  runtimeBinding: boolean
}

export type NetworkGrantAccess = {
  resolveAuth: () => Promise<SyncAuth>
  /** The managed folder for installed grant artifacts and the connection list. */
  grantsDir: () => string
  fetchImpl?: typeof globalThis.fetch
  onAudit?: (record: UcpAuditRecord) => void
  now?: () => Date
}

const CONNECTIONS_FILE = 'connections.json'

/** An active, unexpired grant; anything else cannot be connected. */
export function assertConnectable(grant: NetworkGrant, now: Date): void {
  const expires = grant.expires_at ? Date.parse(grant.expires_at) : Number.NaN
  if (grant.status !== 'active') {
    throw new GrantAccessStoppedError('grant_stopped', `This grant is ${grant.status}.`)
  }
  if (Number.isFinite(expires) && expires <= now.getTime()) {
    throw new GrantAccessStoppedError('grant_stopped', 'This grant has expired.')
  }
}

function isConnection(value: unknown): value is GrantConnection {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'grantId') === 'string' &&
    typeof Reflect.get(value, 'resourceId') === 'string'
  )
}

export function createNetworkGrantService(access: NetworkGrantAccess) {
  const fetchImpl = access.fetchImpl ?? globalThis.fetch
  const grants = createNetworkGrantClient(fetchImpl)
  const artifacts = createNetworkArtifactClient(fetchImpl)
  const now = (): Date => access.now?.() ?? new Date()
  const runtime = new GrantRuntimeRegistry({
    grants,
    resolveAuth: access.resolveAuth,
    ...(access.onAudit ? { onAudit: access.onAudit } : {}),
    ...(access.now ? { now: access.now } : {})
  })

  async function readConnections(): Promise<Record<string, GrantConnection>> {
    try {
      const parsed: unknown = JSON.parse(
        await readFile(join(access.grantsDir(), CONNECTIONS_FILE), 'utf8')
      )
      if (!parsed || typeof parsed !== 'object') {
        return {}
      }
      return Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, GrantConnection] =>
          isConnection(entry[1])
        )
      )
    } catch {
      return {}
    }
  }

  async function writeConnections(entries: Record<string, GrantConnection>): Promise<void> {
    await mkdir(access.grantsDir(), { recursive: true, mode: 0o700 })
    await writeFile(join(access.grantsDir(), CONNECTIONS_FILE), JSON.stringify(entries), {
      mode: 0o600
    })
  }

  async function forget(grantId: string, removeFiles: boolean, reason: string): Promise<void> {
    runtime.teardown(grantId, reason)
    const entries = await readConnections()
    if (entries[grantId]) {
      delete entries[grantId]
      await writeConnections(entries)
    }
    if (removeFiles) {
      await removeGrantArtifact(access.grantsDir(), grantId)
    }
  }

  return {
    list: async (query: GrantListQuery = {}): Promise<NetworkGrantPage> =>
      grants.list(await access.resolveAuth(), query),

    get: async (grantId: string): Promise<NetworkGrant> =>
      grants.get(await access.resolveAuth(), grantId),

    connections: async (): Promise<GrantConnection[]> => Object.values(await readConnections()),

    connect: async (grantId: string, target?: GrantTarget): Promise<GrantConnectResult> => {
      const auth = await access.resolveAuth()
      const grant = await grants.get(auth, grantId)
      assertConnectable(grant, now())
      const token = await grants.exchangeToken(auth, grant.id)
      const bearer = { baseUrl: auth.baseUrl, accessToken: token.access_token }
      const installation =
        grant.access_mode === 'invoke'
          ? null
          : await installGrantArtifact({ grants, artifacts, rootDir: access.grantsDir() }, grant, {
              account: auth,
              bearer
            })
      let runtimeBinding = false
      if (grant.access_mode !== 'pull') {
        runtime.register(grant).adoptToken(token)
        runtimeBinding = true
      }
      const connection: GrantConnection = {
        grantId: grant.id,
        resourceId: grant.resource_id,
        manifestDigest: grant.manifest_digest,
        accessMode: grant.access_mode,
        target: target ?? null,
        installPath: installation?.installPath ?? null,
        connectedAt: now().toISOString()
      }
      const entries = await readConnections()
      entries[grant.id] = connection
      await writeConnections(entries)
      return { grant, connection, installation, runtimeBinding }
    },

    /** One call under a connected invoke grant; connects the binding first when needed. */
    invoke: async (args: {
      grantId: string
      operationId: string
      input: unknown
      idempotencyKey?: string
    }): Promise<GrantInvocationResult> => {
      let binding = runtime.get(args.grantId)
      if (!binding) {
        const grant = await grants.get(await access.resolveAuth(), args.grantId)
        assertConnectable(grant, now())
        binding = runtime.register(grant)
      }
      return binding.invoke(args.operationId, args.input, args.idempotencyKey)
    },

    pause: async (grantId: string): Promise<NetworkGrant> => {
      const grant = await grants.pause(await access.resolveAuth(), grantId)
      runtime.teardown(grantId, 'The grant was paused.')
      return grant
    },

    resume: async (grantId: string): Promise<NetworkGrant> =>
      grants.resume(await access.resolveAuth(), grantId),

    revoke: async (grantId: string, reason?: string): Promise<NetworkGrant> => {
      const grant = await grants.revoke(await access.resolveAuth(), grantId, reason)
      await forget(grantId, true, reason ?? 'The grant was revoked.')
      return grant
    },

    /** IDs of grants with a live runtime binding on this computer. */
    liveBindings: (): string[] => runtime.connectedIds()
  }
}

export type NetworkGrantService = ReturnType<typeof createNetworkGrantService>
export type { GrantListQuery, GrantRole }
