import { app, powerMonitor } from 'electron'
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
  const store = state.store
  const install = (): void => {
    state.core.relayHost?.stop()
    publishDesktopRelayStatus('offline')
    const settings = store?.getSettings()
    state.core.relayHost = installRelayHost({
      runtimeRpc,
      userDataPath: getProfileUserDataPath(),
      appVersion: app.getVersion(),
      whenNetworkReady: state.initialProxyApplicationReady,
      isFenced: () => state.isQuitting,
      onStatus: publishDesktopRelayStatus,
      relayPreference: {
        customMobileRelayUrl: settings?.customMobileRelayUrl,
        disableOfficialMobileRelay: settings?.disableOfficialMobileRelay
      }
    })
  }
  install()
  const unwatch = store?.onSettingsChanged((updates) => {
    if ('customMobileRelayUrl' in updates || 'disableOfficialMobileRelay' in updates) {
      install()
    }
  })
  if (unwatch) {
    app.once('will-quit', unwatch)
  }
  powerMonitor.on('resume', () => state.core.relayHost?.ensureLive())
}
