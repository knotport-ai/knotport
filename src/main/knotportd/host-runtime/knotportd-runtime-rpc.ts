import { KnotportRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { KnotportdOptions } from '../serve-startup/knotportd-start-contract'
import { knotportdCandidateUncommitted } from '../host-lifecycle/knotportd-supervisor-channel'
import { resolveKnotportdWebClientRoot } from '../serve-startup/knotportd-command-arguments'
import {
  clearDesktopRuntimeFallbackPort,
  knotportdWsPortOptions
} from '../serve-startup/knotportd-ws-port-policy'

export function createKnotportdRuntimeRpcServer(
  runtime: KnotportRuntimeService,
  userDataPath: string,
  options: KnotportdOptions,
  bindHost: string,
  onRemoteRuntimeClientReady?: () => void
): KnotportRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new KnotportRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    fenceUntilCommitted: knotportdCandidateUncommitted(),
    // Pin operator exposure across restarts; pairing must not silently widen a loopback bind.
    pinnedBindHost: bindHost,
    onRemoteRuntimeClientReady: onRemoteRuntimeClientReady && {
      notify: onRemoteRuntimeClientReady,
      includeForwardedPairings: Boolean(options.pairingAddress)
    },
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic === true,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: resolveKnotportdWebClientRoot(options.webClientRoot),
    ...knotportdWsPortOptions(options.port)
  })
}
