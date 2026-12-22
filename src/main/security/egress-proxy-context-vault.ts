// Zero-knowledge credential brokering bridge between ContextVault and KnotportEgressProxyDaemon.
// Mints opaque `kp_placeholder_<random>` tokens for sandboxed bots while storing real OAuth tokens
// strictly in the Rust proxy daemon's Zeroizing RAM.
import { randomBytes } from 'node:crypto'
import type {
  BotConnectorPermissionRecord,
  ContextConnectorId
} from '../../shared/context-adapters/types'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { namesAllowedAccount } from '../../shared/context-adapters/permission-policy'
import { ConnectorCredentials } from '../context-adapters/connector-credentials'
import { externalClientIdOf } from '../context-adapters/connector-grant-store'
import { GOOGLE_GRANT_CONNECTORS } from '../context-adapters/connector-grants'
import { resolvePolicyStore } from '../context-adapters/connector-policy-store'
import type { ContextVault } from '../context-adapters/context-vault'
import { sameAccount, type HostCredentials } from '../context-adapters/host-credential-resolver'
import {
  getEgressProxyDaemon,
  type EgressProxyEnv,
  type KnotportEgressProxyDaemon
} from './egress-proxy-daemon'

export type ConnectorEgressTargetSpec = {
  readonly targetHosts: readonly string[]
  readonly headerName: string
  readonly envVar: string
}

export const CONNECTOR_EGRESS_TARGETS: Readonly<Record<string, ConnectorEgressTargetSpec>> = {
  github: {
    targetHosts: ['api.github.com'],
    headerName: 'Authorization',
    envVar: 'GITHUB_TOKEN'
  },
  linear: {
    targetHosts: ['api.linear.app'],
    headerName: 'Authorization',
    envVar: 'LINEAR_API_KEY'
  },
  slack: {
    targetHosts: ['slack.com'],
    headerName: 'Authorization',
    envVar: 'SLACK_BOT_TOKEN'
  },
  google: {
    targetHosts: ['www.googleapis.com', 'gmail.googleapis.com'],
    headerName: 'Authorization',
    envVar: 'GOOGLE_ACCESS_TOKEN'
  },
  gmail: {
    targetHosts: ['gmail.googleapis.com', 'www.googleapis.com'],
    headerName: 'Authorization',
    envVar: 'GOOGLE_ACCESS_TOKEN'
  },
  google_calendar: {
    targetHosts: ['www.googleapis.com'],
    headerName: 'Authorization',
    envVar: 'GOOGLE_CALENDAR_TOKEN'
  },
  google_drive: {
    targetHosts: ['www.googleapis.com'],
    headerName: 'Authorization',
    envVar: 'GOOGLE_DRIVE_TOKEN'
  }
}

export type BrokeredSecretDescriptor = {
  ruleId: string
  botId: string
  connectorId: ContextConnectorId
  accountId: string
  targetHost: string
  headerName: string
  envVar: string
}

export type BrokerBotCredentialsInput = {
  botId: string
  /** Explicit connector allowlist; if omitted, the grants a raw credential can't exceed. */
  permittedConnectors?: readonly ContextConnectorId[]
  /** Optional explicit account IDs per connector; otherwise selects the first connected account. */
  accountIdsByConnector?: Readonly<Partial<Record<string, string>>>
  /** Optional host overrides (e.g., localhost mock target in tests or enterprise API host). */
  targetHostOverrides?: Readonly<Partial<Record<string, readonly string[]>>>
  /** Also allow each connector's target hosts with `scope: 'bot'` in the proxy daemon (default: true). */
  allowConnectorHosts?: boolean
}

export type BrokeredBotCredentialsResult = {
  botId: string
  proxyEnv: Partial<EgressProxyEnv>
  /** Opaque `kp_placeholder_<random>` tokens keyed by connector ID (never real OAuth tokens). */
  placeholdersByConnector: Record<string, string>
  /** Safe child-process environment containing proxy settings and opaque placeholders only. */
  env: Record<string, string>
  descriptors: BrokeredSecretDescriptor[]
}

export type EgressProxyContextVaultBridgeOptions = {
  vault?: ContextVault
  /** The computer's own sign-ins; given with `vault`, else both are the shared runtime's. */
  host?: HostCredentials
  daemon?: KnotportEgressProxyDaemon
  getBotPermissions?: (botId: string) => BotConnectorPermissionRecord[]
}

/** The proxy checks a host, never a method or repository, so only a grant without those limits may
 *  hand a bot its account's raw reach. GitHub always has them: its own broker serves that. */
function mayHoldRawCredential(permission: BotConnectorPermissionRecord): boolean {
  return (
    permission.mode === 'auto_write' &&
    permission.origin !== 'baseline' &&
    permission.connectorId !== 'github'
  )
}

export function mintOpaquePlaceholderToken(): string {
  return `kp_placeholder_${randomBytes(24).toString('base64url')}`
}

function resolveConnectorSpec(connectorId: ContextConnectorId): ConnectorEgressTargetSpec | null {
  const key = String(connectorId).trim().toLowerCase()
  return CONNECTOR_EGRESS_TARGETS[key] ?? null
}

export class EgressProxyContextVaultBridge {
  private readonly explicitVault?: ContextVault
  private readonly explicitHost?: HostCredentials
  private readonly explicitDaemon?: KnotportEgressProxyDaemon
  private readonly explicitGetBotPermissions?: (botId: string) => BotConnectorPermissionRecord[]
  private readonly activeByBot = new Map<string, BrokeredSecretDescriptor[]>()

  constructor(options: EgressProxyContextVaultBridgeOptions = {}) {
    this.explicitVault = options.vault
    this.explicitHost = options.host
    this.explicitDaemon = options.daemon
    this.explicitGetBotPermissions = options.getBotPermissions
  }

  private credentialsOf(connectorId: ContextConnectorId): ConnectorCredentials {
    const name = String(connectorId)
    if (this.explicitVault) {
      return new ConnectorCredentials(connectorId, name, this.explicitVault, this.explicitHost)
    }
    const { vault, host } = getContextAdapterRuntime()
    return new ConnectorCredentials(connectorId, name, vault, host)
  }

  private getDaemon(): KnotportEgressProxyDaemon {
    return this.explicitDaemon ?? getEgressProxyDaemon()
  }

  private permissionsOf(botId: string): BotConnectorPermissionRecord[] {
    const reader = this.explicitGetBotPermissions ?? resolvePolicyStore().indexDb.getBotPermissions
    return reader(botId)
  }

  /**
   * Mints opaque placeholders for a Bot's permitted ContextVault connectors and registers the real
   * OAuth tokens ONLY inside the Rust egress proxy daemon's Zeroizing memory.
   */
  async brokerBotCredentials(
    input: BrokerBotCredentialsInput
  ): Promise<BrokeredBotCredentialsResult> {
    const daemon = this.getDaemon()
    const proxyEnv = daemon.getProxyEnv()
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(proxyEnv)) {
      if (typeof value === 'string') {
        env[key] = value
      }
    }

    // An agent outside Knotport only ever gets results, whatever its grants say.
    if (!daemon.isRunning() || externalClientIdOf(input.botId) !== null) {
      return {
        botId: input.botId,
        proxyEnv,
        placeholdersByConnector: {},
        env,
        descriptors: []
      }
    }

    const permissions = this.permissionsOf(input.botId)
    const connectors =
      input.permittedConnectors !== undefined
        ? [...input.permittedConnectors]
        : permissions.filter(mayHoldRawCredential).map((permission) => permission.connectorId)
    const placeholdersByConnector: Record<string, string> = {}
    const descriptors: BrokeredSecretDescriptor[] = []
    const allowConnectorHosts = input.allowConnectorHosts !== false

    for (const connectorId of connectors) {
      const spec = resolveConnectorSpec(connectorId)
      if (!spec) {
        continue
      }

      const scope = permissions.find((entry) => entry.connectorId === connectorId)?.scope?.accounts
      const credentials = this.credentialsOf(connectorId)
      const account = (
        await credentials.accounts(input.accountIdsByConnector?.[String(connectorId)])
      ).find(
        (entry) =>
          entry.status === 'connected' &&
          (scope === undefined || namesAllowedAccount(scope, entry.accountId))
      )
      if (!account) {
        continue
      }
      const { accountId } = account
      const accessToken = (await credentials.token(accountId).catch(() => '')).trim()
      if (!accessToken) {
        continue
      }

      const targetHosts = input.targetHostOverrides?.[String(connectorId)] ?? spec.targetHosts
      if (targetHosts.length === 0) {
        continue
      }

      const placeholder = mintOpaquePlaceholderToken()
      let registeredAny = false

      for (const rawHost of targetHosts) {
        const targetHost = rawHost.trim().toLowerCase()
        if (!targetHost) {
          continue
        }
        const ruleId = `vault:${input.botId}:${String(connectorId)}:${targetHost}`
        const reg = await daemon.registerSecretRule({
          id: ruleId,
          botId: input.botId,
          placeholder,
          targetHost,
          headerName: spec.headerName,
          realSecret: accessToken
        })
        if (!reg.ok) {
          continue
        }
        registeredAny = true
        if (allowConnectorHosts) {
          await daemon.allowDomain(targetHost, 'bot', input.botId)
        }
        descriptors.push({
          ruleId,
          botId: input.botId,
          connectorId,
          accountId,
          targetHost,
          headerName: spec.headerName,
          envVar: spec.envVar
        })
      }

      if (registeredAny) {
        placeholdersByConnector[String(connectorId)] = placeholder
        env[spec.envVar] = placeholder
      }
    }

    if (descriptors.length > 0) {
      const existing = this.activeByBot.get(input.botId) ?? []
      const byRuleId = new Map<string, BrokeredSecretDescriptor>()
      for (const item of existing) {
        byRuleId.set(item.ruleId, item)
      }
      for (const item of descriptors) {
        byRuleId.set(item.ruleId, item)
      }
      this.activeByBot.set(input.botId, Array.from(byRuleId.values()))
    }

    return {
      botId: input.botId,
      proxyEnv,
      placeholdersByConnector,
      env,
      descriptors
    }
  }

  /** Immediately wipes every injected secret and bot-scoped domain rule for `botId` from Rust RAM. */
  async revokeBotProxySecrets(
    botId: string
  ): Promise<{ ok: boolean; botId: string; removed: number }> {
    this.activeByBot.delete(botId)
    const daemon = this.getDaemon()
    if (!daemon.isRunning()) {
      return { ok: true, botId, removed: 0 }
    }
    const result = await daemon.revokeBotRules(botId)
    return {
      ok: result.ok,
      botId,
      removed: result.removed
    }
  }

  /** Wipes a signed-out account from every bot that held it. The proxy drops a bot's rules together,
   *  so its other connectors are brokered again at its next launch. */
  async revokeAccountSecrets(accountId: string): Promise<void> {
    const holders = [...this.activeByBot].filter(([, held]) =>
      held.some((secret) => sameAccount(secret.accountId, accountId))
    )
    await Promise.all(holders.map(([botId]) => this.revokeBotProxySecrets(botId)))
  }

  listBotBrokeredSecrets(botId: string): readonly BrokeredSecretDescriptor[] {
    return this.activeByBot.get(botId) ?? []
  }
}

let sharedBridge: EgressProxyContextVaultBridge | null = null

export function getEgressProxyContextVaultBridge(): EgressProxyContextVaultBridge {
  if (!sharedBridge) {
    sharedBridge = new EgressProxyContextVaultBridge()
  }
  return sharedBridge
}

export async function brokerBotVaultCredentials(
  input: BrokerBotCredentialsInput
): Promise<BrokeredBotCredentialsResult> {
  return getEgressProxyContextVaultBridge().brokerBotCredentials(input)
}

export async function revokeBotProxySecrets(
  botId: string
): Promise<{ ok: boolean; botId: string; removed: number }> {
  return getEgressProxyContextVaultBridge().revokeBotProxySecrets(botId)
}

export function _setEgressProxyContextVaultBridgeForTests(
  bridge: EgressProxyContextVaultBridge | null
): void {
  sharedBridge = bridge
}

/** An account left this computer: its indexed items go, and no sandbox keeps its token. */
export async function forgetConnectorAccount(
  connectorId: ContextConnectorId,
  accountId: string
): Promise<void> {
  const { indexDb } = resolvePolicyStore()
  // One Google sign-in serves all three of its connectors.
  const shared = GOOGLE_GRANT_CONNECTORS.some((entry) => entry === connectorId)
  for (const entry of shared ? GOOGLE_GRANT_CONNECTORS : [connectorId]) {
    indexDb.deleteByAccount(entry, accountId)
  }
  await sharedBridge?.revokeAccountSecrets(accountId)
}
