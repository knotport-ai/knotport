import { decodeBase64Key } from '../../shared/p2p/p2p-crypto'
import { deriveRouteId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pPeerIdentityKeys } from './p2p-peer-identity-keys'

function routeFor(peerId: P2pEndpointId, key: string | null): string | null {
  return key ? deriveRouteId(peerId, decodeBase64Key(key, 'Peer Ed25519 key')) : null
}

/** Maps peers to their key-bound relay routes and remembers which routes are online. */
export class P2pRelayPeerRoutes {
  /** Peers to re-check after a reconnect, including those whose key is not known yet. */
  readonly watched = new Set<P2pEndpointId>()
  private readonly endpointByRoute = new Map<string, P2pEndpointId>()
  private readonly onlineByRoute = new Map<string, boolean>()
  private readonly pendingChecks = new Map<string, Set<(online: boolean) => void>>()

  constructor(
    private readonly peerKeys: Pick<P2pPeerIdentityKeys, 'getKnown' | 'resolve'>,
    private readonly onStatusChange: (peerId: P2pEndpointId, online: boolean) => void
  ) {}

  known(peerId: P2pEndpointId): string | null {
    return routeFor(peerId, this.peerKeys.getKnown(peerId))
  }

  /** Stays synchronous for a known key so back-to-back sends keep their order. */
  resolve(peerId: P2pEndpointId): string | Promise<string | null> {
    return this.known(peerId) ?? this.peerKeys.resolve(peerId).then((key) => routeFor(peerId, key))
  }

  track(route: string, peerId: P2pEndpointId): void {
    this.watched.add(peerId)
    if (this.endpointByRoute.get(route) === peerId) {
      return
    }
    // After an accepted key change, status updates for the old route no longer describe the peer.
    for (const [oldRoute, endpoint] of this.endpointByRoute) {
      if (endpoint === peerId) {
        this.endpointByRoute.delete(oldRoute)
        this.onlineByRoute.delete(oldRoute)
      }
    }
    this.endpointByRoute.set(route, peerId)
  }

  endpointOf(route: string): P2pEndpointId | undefined {
    return this.endpointByRoute.get(route)
  }

  /** Undefined until the relay has reported on this route. */
  isOnline(route: string): boolean | undefined {
    return this.onlineByRoute.get(route)
  }

  setOnline(route: string, online: boolean): void {
    const previous = this.onlineByRoute.get(route)
    this.onlineByRoute.set(route, online)
    const peerId = this.endpointByRoute.get(route)
    if (peerId && previous !== online) {
      this.onStatusChange(peerId, online)
    }
  }

  /** Waits for the relay's next report on a route, falling back to the last known status. */
  async waitForStatus(route: string, timeoutMs: number): Promise<boolean | null> {
    return await new Promise((resolve) => {
      const checks = this.pendingChecks.get(route) ?? new Set()
      this.pendingChecks.set(route, checks)
      const settle = (online: boolean): void => {
        clearTimeout(timer)
        resolve(online)
      }
      const timer = setTimeout(() => {
        checks.delete(settle)
        resolve(this.isOnline(route) ?? null)
      }, timeoutMs)
      timer.unref?.()
      checks.add(settle)
    })
  }

  settleChecks(route: string, online: boolean): void {
    const checks = this.pendingChecks.get(route)
    this.pendingChecks.delete(route)
    checks?.forEach((settle) => settle(online))
  }

  settleAllChecks(online: boolean): void {
    for (const route of this.pendingChecks.keys()) {
      this.settleChecks(route, online)
    }
  }

  setAllOffline(): void {
    for (const route of this.endpointByRoute.keys()) {
      this.setOnline(route, false)
    }
  }
}
