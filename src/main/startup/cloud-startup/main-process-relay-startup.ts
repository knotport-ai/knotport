import { app, ipcMain, powerMonitor } from 'electron'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import type { KnotportRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { installRelayHost } from '../../runtime/mobile-cloud-relay/relay-host-install'
import { publishDesktopRelayStatus } from './main-process-relay-status'
import { mainProcessState as state } from '../main-process-state'

/**
 * The desktop's or Electron `knotport serve`'s relay, as this process's own Knotport account, so phones
 * reach it without a direct path. Register before proxy readiness; the install waits for it.
 */
export function startMainProcessRelayService(runtimeRpc: KnotportRuntimeRpcServer): void {
  state.core.relayHost = installRelayHost({
    runtimeRpc,
    userDataPath: getProfileUserDataPath(),
    appVersion: app.getVersion(),
    whenNetworkReady: state.initialProxyApplicationReady,
    isFenced: () => state.isQuitting,
    onStatus: publishDesktopRelayStatus,
    gatewayServiceUrl: () => state.store?.getSettings().mobileGatewayServiceUrl
  })
  state.store?.onSettingsChanged((updates) => {
    if ('mobileGatewayServiceUrl' in updates) {
      state.core.relayHost?.gatewayServiceChanged()
    }
  })
  ipcMain.handle('mobile:gatewayServiceAccount', async (event) => {
    if (event.sender.isDestroyed() || event.sender.getType() !== 'window') {
      return { ok: false, reason: 'off' }
    }
    const { readGatewayServiceAccount } =
      await import('../../runtime/gateway/gateway-service-account')
    return readGatewayServiceAccount(
      state.store?.getSettings().mobileGatewayServiceUrl,
      getProfileUserDataPath()
    )
  })
  powerMonitor.on('resume', () => state.core.relayHost?.ensureLive())
}
