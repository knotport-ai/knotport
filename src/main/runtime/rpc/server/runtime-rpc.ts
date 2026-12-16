// Why: the single security boundary for the bundled CLI — auth-token enforcement, metadata publication, transport orchestration.
import { RuntimeRpcMobilePairing } from './runtime-rpc-mobile-pairing'
import { WebSocketTransport } from '../transports/websocket/ws-transport'
import {
  clearActiveAgentBrokerEndpoint,
  clearActiveOwnerControlSocketPath
} from './runtime-rpc-agent-broker'
import { publishHostDescriptor } from '../../hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeRpcServerOptions } from './runtime-rpc-pairing-types'
import { peerViewEnded } from '../../../bots/team-share/teammate-peer-view-request'
import { onTeamSharingSwitched } from '../../../bots/team-share/team-sharing-switch'
import {
  clearGatewayRoute,
  registerGatewayQueueHost,
  gatewayGrantsChanged
} from '../../gateway/gateway-queue-binding'
import { gatewayNetworkEnabled } from '../../gateway/gateway-switches'
import {
  KNOTPORTD_IDLE_STOP_CLOSE_CODE,
  KNOTPORTD_IDLE_STOP_CLOSE_REASON
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-idle-stop-signal'

export type RuntimeRpcClientActivity = {
  openConnections: number
  requestsInFlight: number
  lastRequestAt: number
}

export class KnotportRuntimeRpcServer extends RuntimeRpcMobilePairing {
  private readonly stopFollowingSharing: () => void
  private readonly linkedPhoneOffers = new Set<string>()
  gatewayLinkPairing: () => Promise<{ link?: string; cloud?: string }> = async () => ({})

  constructor(options: KnotportRuntimeRpcServerOptions) {
    super(options)
    // Its share device store owns teammates' devices; the share list and connector reach them here.
    this.runtime.botShareDevices = this
    if (gatewayNetworkEnabled()) {
      registerGatewayQueueHost(
        this.runtime,
        () =>
          this.stopping || this.candidateFenced || this.idleStopFenced
            ? null
            : { keypair: this.e2eeKeypair, registry: this.deviceRegistry },
        {
          userDataPath: this.userDataPath,
          standalone: this.serveNetworkSources !== null,
          route: () =>
            this.mobileRelayPairingProvider?.gatewayRouteId?.() ??
            (this.wsBoundHost ? (process.env.KNOTPORT_GATEWAY_DIRECT_ROUTE_ID ?? null) : null),
          localEndpoint: () => {
            const transport = this.activeTransports.find(
              (candidate): candidate is WebSocketTransport =>
                candidate instanceof WebSocketTransport
            )
            const bound = this.wsBoundHost
            if (!transport || !bound) {
              return null
            }
            // A listener on every interface answers on loopback; a pinned one only on its address.
            const host = bound === '0.0.0.0' || bound === '::' ? '127.0.0.1' : bound
            return `ws://${host.includes(':') ? `[${host}]` : host}:${transport.resolvedPort}`
          },
          mintPhoneOffer: async (address) => {
            const { requestMobilePairingOffer } = await import('./pairing/pairing-offer-requests')
            const offer = await requestMobilePairingOffer(this, {
              address,
              connectionMode: 'local-only',
              offerTtlMs: 10 * 60_000
            })
            if (!offer.available) {
              return null
            }
            // Asked for by the owner's own linked computer: the phone that pairs with this code
            // gets task access here without a second step.
            this.linkedPhoneOffers.add(offer.deviceId)
            return { code: offer.pairingUrl, deviceId: offer.deviceId }
          }
        }
      )
    }
    this.onDeviceKeyRegistered = (offerDeviceId, deviceId) => {
      if (this.linkedPhoneOffers.delete(offerDeviceId)) {
        void this.setGatewayTaskAccess(deviceId, true)
      }
    }
    // Only clients that request gateway routes receive an extended pairing offer.
    this.gatewayLinkPairing = async () => {
      const { gatewayLinkRuntime } = await import('../../gateway/gateway-link-runtime')
      return (await gatewayLinkRuntime(this.runtime)?.pairingExtras()) ?? {}
    }
    // A teammate's view of another's workspace ends with that share, as the owner's view does.
    this.runtime.onBotsWritten(() => {
      const bots = this.runtime.bots.list()
      this.mobileSocketWiring?.closeSockets((socket) => peerViewEnded(socket.device, bots))
    })
    // Sharing off: every teammate's socket closes at once; their devices stay stored for when it's back.
    this.stopFollowingSharing = onTeamSharingSwitched((on) => {
      if (on) {
        void this.phoneCredentialOutbox.drain()
      } else {
        this.phoneCredentialOutbox.stop()
        this.mobileSocketWiring?.closeSockets(
          (socket) =>
            socket.device.botShare !== undefined || socket.device.teammateView !== undefined
        )
      }
    })
  }

  protected override announcePairedDevicesChanged(): void {
    super.announcePairedDevicesChanged()
    gatewayGrantsChanged(this.runtime)
  }

  protected override loadPairingIdentity(): ReturnType<
    RuntimeRpcMobilePairing['loadPairingIdentity']
  > {
    const identity = super.loadPairingIdentity()
    if (identity.ok && gatewayNetworkEnabled()) {
      void import('../../gateway/gateway-queue-binding')
        .then(({ refreshGatewayRoute }) => refreshGatewayRoute(this.runtime))
        .catch(() => {})
    }
    return identity
  }

  /** Each bot's teammates with a share device on it: who already accepted its share. */
  reachedAccounts(): ReadonlyMap<string, ReadonlySet<string>> {
    const reached = new Map<string, Set<string>>()
    for (const device of this.getBotShareDevices()?.list() ?? []) {
      const accounts = reached.get(device.botId) ?? new Set<string>()
      reached.set(device.botId, accounts.add(device.accountId))
    }
    return reached
  }

  /** Why: test-only seam — runs one ownership check instead of waiting out the poll interval. */
  checkRuntimeMetadataOwnership(): Promise<void> {
    return this.metadataOwnershipWatch?.check() ?? Promise.resolve()
  }

  /** The restricted agent broker socket metadata, if started. */
  getAgentBrokerTransport() {
    return this.agentBrokerTransport
  }

  /** What a host's idle exit reads to know whether any client is still using this server. */
  readClientActivity(): RuntimeRpcClientActivity {
    return {
      // Passive watchers (keep-awake on a WSL host) must not hold the server and its distro up.
      openConnections: this.mobileSocketWiring?.idleBlockingConnectionCount ?? 0,
      requestsInFlight: this.clientRequestsInFlight,
      lastRequestAt: this.lastClientRequestAt
    }
  }

  /** Opens a committed update candidate to clients and lets them discover it. */
  openCommittedAdmission(): void {
    if (this.candidateFenced) {
      this.candidateFenced = false
      this.writeMetadata()
      this.watchMetadataOwnership()
    }
  }

  /** Refuses every later message undispatched; 4410 promises nothing unanswered ran, else 1012. */
  fenceForIdleStop(): void {
    this.idleStopFenced = true
    const clean = this.clientRequestsInFlight === 0
    this.mobileSocketWiring?.closeAllConnections(
      clean ? KNOTPORTD_IDLE_STOP_CLOSE_CODE : 1012,
      clean ? KNOTPORTD_IDLE_STOP_CLOSE_REASON : 'knotportd stopping'
    )
  }

  async stop(): Promise<void> {
    this.stopFollowingSharing()
    // Fence new exposure and await pending rebind before snapshotting transports, or late wide listeners can leak into cleared arrays (STA-2370).
    this.stopping = true
    clearGatewayRoute(this.runtime)
    this.linkedPhoneOffers.clear()
    const pendingExposure = this.networkExposurePromise
    if (pendingExposure) {
      await pendingExposure.catch(() => {
        // Failed widening already logged/recovered; await only its transport-array mutations.
      })
    }
    const transports = this.activeTransports
    const stoppedBrokerEndpoint = this.agentBrokerTransport?.endpoint ?? null
    const stoppedOwnerEndpoint =
      this.transports.find((transport) => transport.kind === 'unix')?.endpoint ?? null
    this.activeTransports = []
    this.transports = []
    this.agentBrokerTransport = null
    clearActiveAgentBrokerEndpoint(stoppedBrokerEndpoint)
    clearActiveOwnerControlSocketPath(stoppedOwnerEndpoint)
    this.metadataOwnershipWatch?.stop()
    this.metadataOwnershipWatch = null
    this.phoneCredentialOutbox.stop()
    if (this.hostDescriptor) {
      publishHostDescriptor(this.runtime.getRuntimeId(), null)
    }
    this.mobileSocketWiring?.dispose()
    this.mobileSocketWiring = null
    this.detachPairedServerRows?.()
    this.detachPairedServerRows = null
    this.detachRelayHostsChanges?.()
    this.detachRelayHostsChanges = null
    this.detachWebSocketWiring = null
    const stopResults = await Promise.allSettled(
      transports.map(async (transport) => transport.stop())
    )
    // Relay input is fenced before quit; direct auth may still update lastSeen while transports close.
    this.deviceRegistry?.flushPendingLastSeen()
    // Direct sockets have closed; relay sockets may still close later, so close() also records who is attached.
    this.clientConnectionLog?.close()
    this.clientConnectionLog = null
    const failedStop = stopResults.find((result) => result.status === 'rejected')
    if (failedStop?.status === 'rejected') {
      throw failedStop.reason
    }
    // Shared userData may describe another live runtime; do not erase its metadata.
  }
}
