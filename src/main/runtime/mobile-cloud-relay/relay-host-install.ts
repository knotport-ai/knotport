// The cloud relay on any host: the desktop app, Electron `knotport serve` and knotportd.
import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { onTeamFeatureBlockChanged } from '../../knotport-profiles/cloud-auth/active-team-capabilities'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../shared/knotport-profiles/knotport-cloud-team-policy'
import type { KnotportRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import { RELAY_HOST_CLOSE_REASON } from '../../../shared/remote-runtime/relay/relay-host-close-reason'
import type { MobileRelayStatusPublisher } from '../../../shared/remote-runtime/relay/mobile-relay-status'
import type { DesktopRelayService } from './desktop-relay-service'
import { createDesktopRelayServiceInstaller } from './desktop-relay-service-installer'
import {
  selectDesktopRelay,
  type DesktopRelayPreference
} from '../../../shared/remote-runtime/relay/desktop-relay-preference'

export type RelayHostOptions = {
  runtimeRpc: KnotportRuntimeRpcServer
  /** This host's own data folder, so the relay serves its own Knotport account and keys. */
  userDataPath: string
  appVersion: string
  // App-owned fetchers must not run ahead of the persisted proxy.
  whenNetworkReady: Promise<unknown>
  /** Quitting or relaunching: nothing new starts. */
  isFenced: () => boolean
  onStatus: MobileRelayStatusPublisher
  relayPreference?: DesktopRelayPreference
}

export type RelayHost = {
  /** A sign-in or account switch: retry a refused install and re-read who the relay serves. */
  accountChanged: () => void
  /** Before revoking: refuse installs until the next sign-in and tell paired phones it signed out. */
  signOutStarted: () => void
  /** Quit or relaunch: close now without looking like a sign-out. */
  fence: () => void
  /** Sleep can expire the token with no retry timer; wake is the recovery opportunity. */
  ensureLive: () => void
  /** Stops timers, for a host that stops without exiting. */
  stop: () => void
}

/** Starts once RPC has its pairing identity; installs lazily again on pairing demand or sign-in. */
export function installRelayHost(options: RelayHostOptions): RelayHost {
  let service: DesktopRelayService | null = null
  let signingOut = false
  let stopped = false
  const installer = createDesktopRelayServiceInstaller({
    runtimeRpc: options.runtimeRpc,
    whenNetworkReady: options.whenNetworkReady,
    isFenced: () => stopped || options.isFenced(),
    create: async () => {
      const cloudAuth = getKnotportCloudAuthConfig()
      if (!cloudAuth.configured) {
        return null
      }
      const relay = selectDesktopRelay(
        options.relayPreference ?? {},
        cloudAuth.config.relayDirectorUrl
      )
      if (!relay) {
        return null
      }
      const { DesktopRelayService } = await import('./desktop-relay-service')
      return new DesktopRelayService({
        authConfig: { ...cloudAuth.config, relayDirectorUrl: relay.origin },
        customRelay: relay.custom,
        userDataPath: options.userDataPath,
        appVersion: options.appVersion,
        runtimeRpc: options.runtimeRpc,
        onStatus: options.onStatus
      })
    },
    onInstalled: (installed) => {
      service = installed
    }
  })
  const stopWatchingPolicy = onTeamFeatureBlockChanged(
    KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.mobileRelay,
    (blocked) => {
      if (signingOut || options.isFenced()) {
        return
      }
      if (blocked) {
        service?.fenceAndCloseNow()
      }
      service?.authMutated()
    }
  )
  options.runtimeRpc.setMobileRelayPairingProviderInstaller(() => installer.ensure())
  void installer.ensure()
  return {
    accountChanged: () => {
      signingOut = false
      void installer.authChanged()
      service?.authMutated()
    },
    signOutStarted: () => {
      signingOut = true
      installer.suspend()
      service?.fenceAndCloseNow(RELAY_HOST_CLOSE_REASON.SIGNED_OUT)
    },
    fence: () => service?.fenceAndCloseNow(),
    ensureLive: () => service?.ensureLive(),
    stop: () => {
      stopped = true
      stopWatchingPolicy()
      options.runtimeRpc.setMobileRelayPairingProviderInstaller(null)
      options.runtimeRpc.setMobileRelayPairingProvider(null)
      service?.stop()
    }
  }
}
