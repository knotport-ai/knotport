import { hostname } from 'node:os'
import { reachablePairingInterfaces } from '../../../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import { getPairingNetworkInterfaces, pinnedListenerAddress } from './pairing-network-interfaces'
import type { DefaultRouteInterfaceLookup } from './pairing-network-interfaces'

export type DirectEndpointServer = {
  getBoundWebSocketHost(): string | null
  getWebSocketEndpoint(): string | null
}

/** Every address a phone on one of this host's networks can dial right now: its Wi‑Fi or cable, and
 *  private networks such as Tailscale. Empty while the listener answers on loopback only. */
export async function directPairingEndpoints(
  server: DirectEndpointServer,
  lookup?: DefaultRouteInterfaceLookup
): Promise<string[]> {
  const bound = server.getBoundWebSocketHost()
  const listening = server.getWebSocketEndpoint()
  if (!bound || !listening || pinnedListenerAddress(bound) === null) {
    return []
  }
  const { protocol, port } = new URL(listening)
  if ((protocol !== 'ws:' && protocol !== 'wss:') || !port) {
    return []
  }
  const interfaces = reachablePairingInterfaces(await getPairingNetworkInterfaces(bound, lookup))
  return interfaces.map(({ address }) => `${protocol}//${address}:${port}`)
}

/** A Mac's own name on the local network. It outlives a new address from the router, so a paired
 *  phone finds the computer again without a new code. */
export function localNameEndpoint(endpoints: readonly string[], name = hostname()): string | null {
  const parsed = endpoints[0] ? new URL(endpoints[0]) : null
  return parsed?.port && /^[a-z0-9-]+\.local$/i.test(name)
    ? `${parsed.protocol}//${name.toLowerCase()}:${parsed.port}`
    : null
}

/** Read while a phone's lease renews, which cannot wait: answers what was last seen and looks again
 *  for the next renewal, so a change of network reaches connected phones within a lease. */
export function directEndpointsReader(server: DirectEndpointServer): () => string[] | undefined {
  let known: string[] | undefined
  let looking = false
  return () => {
    if (!looking) {
      looking = true
      void directPairingEndpoints(server)
        .then((endpoints) => {
          const name = localNameEndpoint(endpoints)
          known = endpoints.length > 0 ? [...endpoints, ...(name ? [name] : [])] : undefined
        })
        .catch(() => undefined)
        .finally(() => {
          looking = false
        })
    }
    return known
  }
}
