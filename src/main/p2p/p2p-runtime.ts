import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  botEditsWithoutAsking,
  botRunsCommandsWithoutAsking
} from '../bots/bot-session-permission-mode'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { P2P_EVENT_CHANNEL, type P2pPushEvent } from '../../shared/p2p/p2p-events'
import {
  createKnotportRuntimeBotAdapter,
  createRuntimeBotItemsPort,
  type DesktopBotRuntimeAdapter
} from '../bots/shared-groups/desktop-bot-runtime-adapter'
import { desktopNonOwnerTrustStore } from '../bots/shared-groups/non-owner-trust-store'
import { sharedBotPendingApprovals } from '../bots/shared-groups/shared-bot-pending-approvals'
import {
  executeFallbackBotTurn,
  type SharedBotRunnerSettings
} from '../bots/shared-groups/desktop-fallback-bot-turn'
import { resolveBotFailoverProvider } from '../bots/bot-provider-failover'
import { privateModeOwnerNoticeHandlers } from '../bots/bot-owner-failover-notice'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { HttpP2pKeyDirectoryClient, type P2pKeyDirectoryClient } from './p2p-key-directory-client'
import { P2pPeerIdentityKeys } from './p2p-peer-identity-keys'
import { P2pPrivateBotRunner, type P2pPrivateBotRunnerDeps } from './p2p-private-bot-runner'
import { P2pPrivateService } from './p2p-private-service'
import { P2pStoreDb } from './p2p-store-db'
import { P2pTransportMux } from './p2p-transport-mux'
import { WssStatelessRelayChannel } from './p2p-wss-relay-channel'

let sharedService: P2pPrivateService | null = null
let activeRelayChannel: WssStatelessRelayChannel | null = null
let activeBotRunner: P2pPrivateBotRunner | null = null
let activeAccountId: string | null = null
let unsubServiceEvents: (() => void) | null = null
const runtimeEventListeners = new Set<(event: P2pPushEvent) => void>()

export function formatAccountP2pEndpointId(accountId: string, deviceId = 'primary'): P2pEndpointId {
  const safeEntity = accountId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128) || 'local'
  const safeDevice = deviceId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128) || 'primary'
  return `person:${safeEntity}:${safeDevice}`
}

export function resolveP2pRelayUrl(
  cloudApiBaseUrl: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const configured = env.KNOTPORT_P2P_RELAY_URL?.trim()
  if (configured) {
    return configured
  }
  const base = cloudApiBaseUrl?.trim()
  if (!base) {
    return null
  }
  try {
    const parsed = new URL('/v1/p2p', base.endsWith('/') ? base : `${base}/`)
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'ws:'
    } else if (parsed.protocol === 'https:') {
      parsed.protocol = 'wss:'
    } else if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

function attachServiceEventForwarding(service: P2pPrivateService): void {
  unsubServiceEvents?.()
  unsubServiceEvents = service.onEvent((event) => {
    getRuntimeDesktopSurface().sendToRenderers?.(P2P_EVENT_CHANNEL, event)
    for (const listener of runtimeEventListeners) {
      listener(event)
    }
  })
}

export function onP2pRuntimeEvent(listener: (event: P2pPushEvent) => void): () => void {
  runtimeEventListeners.add(listener)
  return () => runtimeEventListeners.delete(listener)
}

export function getP2pPrivateService(): P2pPrivateService {
  if (!sharedService) {
    const dbPath = join(homedir(), '.knotport', 'p2p-private.sqlite')
    const store = new P2pStoreDb({ dbPath })
    const existing = store.getLocalIdentity()
    const localEndpointId: P2pEndpointId = existing?.endpointId ?? 'person:local:primary'
    sharedService = new P2pPrivateService({
      localEndpointId,
      store,
      transportMux: new P2pTransportMux()
    })
    attachServiceEventForwarding(sharedService)
  }
  return sharedService
}

export function activePrivateBotApprovalAllowed(
  accountId: string,
  conversationId: string,
  botId: string,
  ownerRequest: boolean
): boolean {
  if (activeAccountId !== accountId || !sharedService) {
    return false
  }
  try {
    const peer = parseP2pEndpointId(conversationId).canonical
    const permission = sharedService.getPrivateBotPermission(peer, botId)
    return ownerRequest || permission === null || permission.mentionableBy === 'members'
  } catch {
    return false
  }
}

export function queueP2pScopedBotRun(
  input: Parameters<P2pPrivateBotRunner['queueScopedBotRun']>[0]
): boolean {
  return activeBotRunner?.queueScopedBotRun(input) ?? false
}

export type P2pBotRuntimeHooks = {
  listBots: () => readonly Bot[]
  getRuntime?: () => KnotportRuntimeService | null
  getSettings?: () => SharedBotRunnerSettings
  getPeerDisplayName?: (peerEndpointId: P2pEndpointId) => string | null
  isPeerAllowedBot?: (peerEndpointId: P2pEndpointId, botId: string) => boolean
  resolveDirectConversationId?: P2pPrivateBotRunnerDeps['resolveDirectConversationId']
  resolveModelPolicy?: P2pPrivateBotRunnerDeps['resolveModelPolicy']
}

export type ConnectP2pAccountOptions = {
  accountId: string
  cloudApiBaseUrl: string
  getAuthToken: () => Promise<string | null> | string | null
  userDataPath?: string
  relayUrl?: string | null
  keyDirectory?: P2pKeyDirectoryClient
  fetchImpl?: typeof fetch
  env?: NodeJS.ProcessEnv
  botRuntime?: P2pBotRuntimeHooks
}

/**
 * Connects the P2P private service for a signed-in Knotport account:
 * publishes the local Ed25519/X25519 key bundle to `/v1/p2p/keys/:endpoint_id`
 * and maintains a live WebSocket connection to the stateless relay.
 */
export async function connectP2pForAccount(
  options: ConnectP2pAccountOptions
): Promise<P2pPrivateService> {
  if (sharedService && activeAccountId === options.accountId) {
    return sharedService
  }
  disconnectP2pForAccount()

  const localEndpointId = formatAccountP2pEndpointId(options.accountId, 'primary')
  const safeAccount = options.accountId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'local'
  const dbDir = options.userDataPath ?? join(homedir(), '.knotport')
  const dbPath = join(dbDir, `p2p-private-${safeAccount}.sqlite`)
  const store = new P2pStoreDb({ dbPath })
  const transportMux = new P2pTransportMux()
  const relayUrl =
    options.relayUrl !== undefined
      ? options.relayUrl
      : resolveP2pRelayUrl(options.cloudApiBaseUrl, options.env)
  const keyDirectory =
    options.keyDirectory ??
    new HttpP2pKeyDirectoryClient({
      baseUrl: options.cloudApiBaseUrl,
      getAuthToken: options.getAuthToken,
      fetchImpl: options.fetchImpl
    })

  const service = new P2pPrivateService({
    localEndpointId,
    store,
    transportMux,
    keyDirectory,
    relayHints: relayUrl ? [relayUrl] : []
  })
  sharedService = service
  activeAccountId = options.accountId
  attachServiceEventForwarding(service)

  if (options.botRuntime) {
    const botRuntime = options.botRuntime
    let cachedRuntime: KnotportRuntimeService | null = null
    let cachedAdapter: DesktopBotRuntimeAdapter | null = null
    const resolveAdapter = (): DesktopBotRuntimeAdapter | null => {
      const runtime = botRuntime.getRuntime?.() ?? null
      if (!runtime) {
        return null
      }
      if (runtime !== cachedRuntime || !cachedAdapter) {
        cachedRuntime = runtime
        cachedAdapter = createKnotportRuntimeBotAdapter(runtime)
      }
      return cachedAdapter
    }
    activeBotRunner = new P2pPrivateBotRunner({
      service,
      listBots: botRuntime.listBots,
      getLocalAccountId: () => options.accountId,
      editsWithoutAsking: (bot) => botEditsWithoutAsking(bot, botRuntime.getSettings?.()),
      runsCommandsWithoutAsking: (bot) =>
        botRunsCommandsWithoutAsking(bot, botRuntime.getSettings?.()),
      getPeerDisplayName: botRuntime.getPeerDisplayName,
      isPeerAllowedBot: botRuntime.isPeerAllowedBot,
      resolveDirectConversationId: botRuntime.resolveDirectConversationId,
      resolveModelPolicy: botRuntime.resolveModelPolicy,
      executeTurn: async (input) => {
        const adapter = resolveAdapter()
        if (adapter) {
          return await adapter.runTurn(input)
        }
        if (!botRuntime.getSettings) {
          throw new Error('Knotport runtime and local agent settings unavailable')
        }
        return await executeFallbackBotTurn(input, botRuntime.getSettings)
      },
      resolveFailoverProvider: async (args) => {
        const runtime = botRuntime.getRuntime?.() ?? null
        if (!runtime || sharedService !== service) {
          return null
        }
        return resolveBotFailoverProvider(runtime, {
          currentAgent: args.currentAgent,
          excludeAgents: args.triedProviders,
          forceSwitch: args.reason === 'reactive',
          turnPolicy: args.turnPolicy,
          cause: args.cause,
          ...(args.plan ? { plan: args.plan } : {})
        })
      },
      // Both notices stay on this device, in the bot's Home chat; the peer never reads them.
      ...privateModeOwnerNoticeHandlers({
        getRuntime: botRuntime.getRuntime,
        listBots: botRuntime.listBots,
        isCurrent: () => sharedService === service,
        onError: (error) => console.warn('[p2p-private-bot-runner] owner notice failed:', error)
      }),
      stopSession: async (sessionId) => {
        const adapter = resolveAdapter()
        if (adapter) {
          await adapter.stopSession(sessionId)
        }
      },
      trustStore: desktopNonOwnerTrustStore,
      approvalRegistry: sharedBotPendingApprovals,
      ...(botRuntime.getRuntime
        ? { botItems: createRuntimeBotItemsPort(botRuntime.getRuntime) }
        : {}),
      onError: (err) => {
        console.warn('[p2p-private-bot-runner] error:', err)
      }
    })
  }

  let keyBundlePublished = false
  const ensurePublished = (): void => {
    if (keyBundlePublished || sharedService !== service) {
      return
    }
    void service
      .publishLocalKeyBundle()
      .then(() => {
        keyBundlePublished = true
      })
      .catch((err) => {
        console.warn('[p2p-runtime] Failed to publish local P2P key bundle:', err)
      })
  }

  const identity = service.getLocalIdentity()
  if (relayUrl) {
    const relay = new WssStatelessRelayChannel({
      relayUrl,
      localEndpointId,
      identityEd25519PubBase64: identity.identityEd25519Pub,
      identityEd25519Priv: new Uint8Array(
        Buffer.from(identity.secrets.identityEd25519PrivBase64, 'base64')
      ),
      peerKeys: new P2pPeerIdentityKeys(store, keyDirectory),
      autoReconnect: true
    })
    relay.onConnected(ensurePublished)
    activeRelayChannel = relay
    transportMux.registerChannel(relay)
    void relay.connect().catch((err) => {
      console.warn('[p2p-runtime] Initial P2P relay connection failed, will retry:', err)
    })
  }

  ensurePublished()
  return service
}

export function disconnectP2pForAccount(): void {
  activeBotRunner?.dispose()
  activeBotRunner = null
  unsubServiceEvents?.()
  unsubServiceEvents = null
  activeRelayChannel?.close()
  activeRelayChannel = null
  sharedService?.dispose()
  sharedService = null
  activeAccountId = null
}

export function setP2pPrivateServiceForTests(service: P2pPrivateService): void {
  disconnectP2pForAccount()
  sharedService = service
  attachServiceEventForwarding(service)
}

export function _resetP2pRuntimeForTests(): void {
  disconnectP2pForAccount()
  runtimeEventListeners.clear()
}
