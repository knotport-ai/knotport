import type { ServeReadiness } from '../../server/serve-readiness'
import type { KnotportRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { buildServePairingReadiness } from '../../server/serve-pairing-readiness'
import type { KnotportdHealth } from '../diagnostics/knotportd-health'
import type { KnotportdOptions } from './knotportd-start-contract'

export async function buildKnotportdServeReadiness(input: {
  options: KnotportdOptions
  runtimeId: string
  rpc: Pick<KnotportRuntimeRpcServer, 'getWebSocketEndpoint' | 'createPairingOffer'>
  collectHealth: () => Promise<KnotportdHealth>
}): Promise<ServeReadiness> {
  return {
    runtimeId: input.runtimeId,
    ...(await buildServePairingReadiness(input.options, input.rpc)),
    // WSL CLI reconciliation runs only in desktop launch, so no repair is pending here.
    managedWslCliReconciliation: 'settled',
    // Deployers inspect readiness health to reject hosts whose terminal daemon is unavailable.
    health: await input.collectHealth()
  }
}
