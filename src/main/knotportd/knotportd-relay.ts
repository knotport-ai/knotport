import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type {
  MobileRelayStatus,
  MobileRelayStatusDetail
} from '../../shared/remote-runtime/relay/mobile-relay-status'
import { installRelayHost, type RelayHost } from '../runtime/mobile-cloud-relay/relay-host-install'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import type { BackendServiceCleanup } from '../backend/service-composition'

export type KnotportdRelay = Pick<RelayHost, 'accountChanged' | 'signOutStarted'> & {
  start: (rpc: KnotportRuntimeRpcServer) => void
  /** What the local desktop window's pairing page shows; offline until the relay reports. */
  status?: () => MobileRelayStatusDetail
  onStatus?: (listener: (detail: MobileRelayStatusDetail) => void) => () => void
}

/**
 * knotportd's relay, as its own Knotport account and keys, so phones reach it without a direct path.
 * Created before the account so its sign-in and sign-out hooks always find it.
 */
export function createKnotportdRelay(
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  install: typeof installRelayHost = installRelayHost
): KnotportdRelay {
  let host: RelayHost | null = null
  let stopping = false
  let lastStatus: MobileRelayStatus | null = null
  const statusListeners = new Set<(detail: MobileRelayStatusDetail) => void>()
  return {
    status: () => ({ status: lastStatus ?? 'offline' }),
    onStatus: (listener) => {
      statusListeners.add(listener)
      return () => {
        statusListeners.delete(listener)
      }
    },
    accountChanged: () => host?.accountChanged(),
    signOutStarted: () => host?.signOutStarted(),
    // Call after RPC starts and automations register their cleanups: cleanups run newest first, so
    // the fence comes before both.
    start: (rpc) => {
      const app = getAppEnvironment()
      const started = install({
        runtimeRpc: rpc,
        userDataPath: app.getPath('userData'),
        appVersion: app.getVersion(),
        // knotportd applies no persisted proxy.
        whenNetworkReady: Promise.resolve(),
        isFenced: () => stopping,
        // No window shows it; the log is where an operator looks.
        onStatus: (status) => {
          if (status !== lastStatus) {
            lastStatus = status
            console.error(`[knotportd] relay ${status}`)
            for (const listener of statusListeners) {
              listener({ status })
            }
          }
        }
      })
      host = started
      registerCleanup(() => {
        stopping = true
        started.fence()
        started.stop()
      })
    }
  }
}
