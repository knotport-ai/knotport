import { access, stat } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type {
  ContextConnectorCapabilities,
  ContextItem,
  ContextWriteAction
} from '../../../shared/context-adapters/types'
import type {
  ContextAdapter,
  ContextAdapterStatus,
  ContextSyncResult,
  ContextWriteResult
} from '../context-adapter'
import type { ContextVault } from '../context-vault'

export type TimnehMirrorTransport = {
  isAvailable(): Promise<boolean>
  pullItems(profileId: string, cursor: string | null): Promise<ContextSyncResult>
  pushItem(profileId: string, item: ContextItem): Promise<{ ok: boolean; entryId?: string }>
  writeEntry(profileId: string, action: ContextWriteAction): Promise<ContextWriteResult>
}

export type TimnehLocalDetectionResult = {
  available: boolean
  nodePath?: string
  label?: string
}

export type TimnehLocalDetector = (nodePath?: string) => Promise<TimnehLocalDetectionResult>

export type TimnehContextAdapterOptions = {
  enabled?: boolean
  profileId?: string
  vault?: ContextVault
  transport?: TimnehMirrorTransport
  detectLocal?: TimnehLocalDetector
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath)
    return true
  } catch {
    return false
  }
}

async function findTimnehBinaryOnPath(): Promise<string | null> {
  const pathEnv = process.env.PATH ?? ''
  if (!pathEnv) {
    return null
  }
  const binaryNames =
    process.platform === 'win32' ? ['timneh.exe', 'timneh.cmd', 'timneh.bat'] : ['timneh']
  const checkMode = process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK
  for (const dir of pathEnv.split(delimiter)) {
    const trimmed = dir.trim()
    if (!trimmed) {
      continue
    }
    for (const binName of binaryNames) {
      const candidate = join(trimmed, binName)
      try {
        await access(candidate, checkMode)
        return candidate
      } catch {
        // Continue searching PATH.
      }
    }
  }
  return null
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export async function detectLocalTimneh(nodePath?: string): Promise<TimnehLocalDetectionResult> {
  const explicit = nodePath?.trim()
  if (explicit) {
    if (isHttpUrl(explicit)) {
      return { available: true, nodePath: explicit, label: explicit }
    }
    if (await pathExists(explicit)) {
      return { available: true, nodePath: explicit, label: explicit }
    }
    return { available: false }
  }

  const defaultDir = join(homedir(), '.timneh')
  if (await pathExists(defaultDir)) {
    return { available: true, nodePath: defaultDir, label: 'Local memory node (~/.timneh)' }
  }

  const binary = await findTimnehBinaryOnPath()
  if (binary) {
    return { available: true, nodePath: binary, label: 'Local Timneh CLI' }
  }

  return { available: false }
}

/**
 * Optional bidirectional Timneh adapter/sink. When Timneh is not installed or
 * enabled, this adapter remains inactive and never blocks local SQLite FTS5 indexing.
 */
export class TimnehContextAdapter implements ContextAdapter {
  readonly id = 'timneh' as const
  readonly displayName = 'Timneh'
  readonly capabilities: ContextConnectorCapabilities = {
    canRead: true,
    canWrite: true,
    supportsIncrementalSync: true
  }

  private enabled: boolean
  private profileId: string
  private readonly vault?: ContextVault
  private readonly transport?: TimnehMirrorTransport
  private readonly detectLocal: TimnehLocalDetector

  constructor(options: TimnehContextAdapterOptions = {}) {
    this.enabled = options.enabled ?? false
    this.profileId = options.profileId ?? 'default'
    this.vault = options.vault
    this.transport = options.transport
    this.detectLocal = options.detectLocal ?? detectLocalTimneh
  }

  async connect(params: Record<string, unknown>): Promise<ContextAdapterStatus> {
    if (typeof params.profileId === 'string' && params.profileId.trim().length > 0) {
      this.profileId = params.profileId.trim()
    }
    const requestedPath =
      typeof params.nodePath === 'string' && params.nodePath.trim().length > 0
        ? params.nodePath.trim()
        : undefined

    const transportAvailable = (await this.transport?.isAvailable()) ?? false
    const detection = transportAvailable
      ? { available: true, nodePath: requestedPath, label: `Timneh (${this.profileId})` }
      : await this.detectLocal(requestedPath)

    if (!detection.available) {
      this.enabled = false
      return {
        connectorId: 'timneh',
        accountId: this.profileId,
        accountLabel: `Timneh (${this.profileId})`,
        status: 'disconnected',
        lastError: 'Timneh local node is not available.'
      }
    }

    this.enabled = true
    const accountLabel =
      typeof params.accountLabel === 'string' && params.accountLabel.trim().length > 0
        ? params.accountLabel.trim()
        : (detection.label ?? `Timneh (${this.profileId})`)

    if (this.vault) {
      const now = Date.now()
      await this.vault.saveCredential({
        connectorId: 'timneh',
        accountId: this.profileId,
        accountLabel,
        accessToken: null,
        refreshToken: null,
        grantedScopes: ['read', 'write'],
        status: 'connected',
        metadata: detection.nodePath ? { nodePath: detection.nodePath } : {},
        connectedAt: now,
        updatedAt: now
      })
    }

    return {
      connectorId: 'timneh',
      accountId: this.profileId,
      accountLabel,
      status: 'connected'
    }
  }

  async disconnect(accountId: string): Promise<void> {
    this.enabled = false
    if (this.vault) {
      await this.vault.removeCredential('timneh', accountId)
    }
  }

  async status(accountId?: string): Promise<readonly ContextAdapterStatus[]> {
    if (this.vault) {
      const accounts = await this.vault.listAccountsForConnector('timneh')
      if (accounts.length > 0) {
        const filtered = accountId
          ? accounts.filter((account) => account.accountId === accountId)
          : accounts
        return filtered.map((account) => ({
          connectorId: 'timneh' as const,
          accountId: account.accountId,
          accountLabel: account.accountLabel,
          status: account.status
        }))
      }
    }
    if (!this.enabled) {
      return []
    }
    if (accountId && accountId !== this.profileId) {
      return []
    }
    const available = (await this.transport?.isAvailable()) ?? false
    return [
      {
        connectorId: 'timneh',
        accountId: this.profileId,
        accountLabel: `Timneh (${this.profileId})`,
        status: available ? 'connected' : 'disconnected'
      }
    ]
  }

  async syncIncremental(accountId: string, cursor: string | null): Promise<ContextSyncResult> {
    if (!this.enabled || !this.transport) {
      return { items: [], deletedIds: [], nextCursor: cursor, hasMore: false }
    }
    if (!(await this.transport.isAvailable())) {
      return { items: [], deletedIds: [], nextCursor: cursor, hasMore: false }
    }
    return this.transport.pullItems(accountId, cursor)
  }

  async mirrorItemsToTimneh(items: readonly ContextItem[]): Promise<number> {
    if (!this.enabled || !this.transport || items.length === 0) {
      return 0
    }
    if (!(await this.transport.isAvailable())) {
      return 0
    }
    let mirrored = 0
    for (const item of items) {
      const result = await this.transport.pushItem(this.profileId, item)
      if (result.ok) {
        mirrored += 1
      }
    }
    return mirrored
  }

  async executeWrite(accountId: string, action: ContextWriteAction): Promise<ContextWriteResult> {
    if (!this.enabled || !this.transport || !(await this.transport.isAvailable())) {
      throw new Error('Timneh adapter is not enabled or unavailable')
    }
    return this.transport.writeEntry(accountId, action)
  }
}
