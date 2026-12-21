import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import type {
  MobileRelayStatus,
  MobileRelayStatusDetail
} from '../../shared/remote-runtime/relay/mobile-relay-status'
import { onGatewayServiceKeyChanged } from '../runtime/gateway/gateway-service-key-store'
import { installRelayHost, type RelayHost } from '../runtime/mobile-cloud-relay/relay-host-install'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import type { BackendServiceCleanup } from '../backend/service-composition'

export type KnotportdRelaySettingsStore = {
  getSettings: () => Pick<GlobalSettings, 'mobileGatewayServiceUrl'>
  onSettingsChanged: (listener: (updates: Partial<GlobalSettings>) => void) => (() => void) | void
}

export type KnotportdRelay = Pick<
  RelayHost,
  'accountChanged' | 'signOutStarted' | 'gatewayServiceChanged'
> & {
  start: (rpc: KnotportRuntimeRpcServer) => void
  /** The gateway service saved in settings, read by desktop mobile IPC and Relay installs. */
  gatewayServiceUrl?: () => string | null | undefined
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
  optionsOrInstall?:
    | typeof installRelayHost
    | {
        store?: KnotportdRelaySettingsStore
        install?: typeof installRelayHost
      }
): KnotportdRelay {
  const store = typeof optionsOrInstall === 'object' ? optionsOrInstall.store : undefined
  const install =
    typeof optionsOrInstall === 'function'
      ? optionsOrInstall
      : (optionsOrInstall?.install ?? installRelayHost)
  let host: RelayHost | null = null
  let stopping = false
  let lastStatus: MobileRelayStatus | null = null
  const statusListeners = new Set<(detail: MobileRelayStatusDetail) => void>()
  const gatewayServiceUrl = () => store?.getSettings().mobileGatewayServiceUrl
  return {
    status: () => ({ status: lastStatus ?? 'offline' }),
    onStatus: (listener) => {
      statusListeners.add(listener)
      return () => {
        statusListeners.delete(listener)
      }
    },
    gatewayServiceUrl,
    accountChanged: () => host?.accountChanged(),
    signOutStarted: () => host?.signOutStarted(),
    gatewayServiceChanged: () => host?.gatewayServiceChanged(),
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
        gatewayServiceUrl,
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
      const stopSettingsWatch = store?.onSettingsChanged((updates) => {
        if ('mobileGatewayServiceUrl' in updates) {
          started.gatewayServiceChanged()
        }
      })
      const stopKeyWatch = onGatewayServiceKeyChanged(() => started.gatewayServiceChanged())
      registerCleanup(() => {
        stopping = true
        stopSettingsWatch?.()
        stopKeyWatch()
        started.fence()
        started.stop()
      })
    }
  }
}
