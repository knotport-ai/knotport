import { withdrawHostBadges } from '../runtime/gateway/host-badge-reporter'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { botAccountSwitchBlocker } from '../bots/bot-account-switch-blocker'
import { KnotportAccountService } from '../knotport-profiles/knotport-account-service'
import { flushUnsavedCloudSessions } from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import {
  installKnotportServerSignIn,
  KnotportServerSignIn
} from '../knotport-profiles/knotport-server-sign-in'
import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import { installUcpService } from '../ucp/ucp-service-slot'
import type { BotController } from '../bots/bot-controller'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import { runtimeCloudEvents } from '../mcp-events/mcp-events-runtime'
import type { KnotportdRelay, KnotportdRelaySettingsStore } from './knotportd-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { knotportdServedProfileId } from './knotportd-served-profile'
import type * as KnotportdConnector from './knotportd-connector'
import { scheduleTeamPolicyRefresh } from '../knotport-profiles/cloud-auth/team-policy-refresh'
import { KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL } from '../../shared/knotport-profiles/knotport-profiles'
import { broadcastToDesktopHost, isTauriLocalDesktopProcess } from './desktop-host/desktop-ipc-host'
import { knotportdDesktopHostHooks } from './desktop-host/desktop-host-hooks'
import {
  activeBotDirectorySignedIn,
  refreshActivePeopleAccount,
  leaveActivePeopleServices
} from '../people/chat/chat-service-slot'
import { openInDefaultBrowser } from './desktop-host/open-in-default-browser'

/** The daemon's relay host and its Knotport account, which signs the relay in and out. */
export async function installKnotportdRelayAndAccount(
  runtime: Parameters<typeof installKnotportdKnotportAccount>[0],
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  store?: KnotportdRelaySettingsStore
): Promise<KnotportdRelay> {
  const { createKnotportdRelay } = await import('./knotportd-relay')
  const relay = createKnotportdRelay(registerCleanup, { store })
  installKnotportdKnotportAccount(runtime, relay, registerCleanup)
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installKnotportdConnectorHost(
  ...args: Parameters<typeof KnotportdConnector.installKnotportdConnector>
): Promise<ReturnType<typeof KnotportdConnector.installKnotportdConnector>> {
  const { installKnotportdConnector } = await import('./knotportd-connector')
  return installKnotportdConnector(...args)
}

/** knotportd's Knotport account: signed in only through a client that relays the code, never a browser here. */
export function installKnotportdKnotportAccount(
  runtime: Parameters<typeof runtimeCloudEvents>[0] & {
    bots: Pick<BotController, 'list'>
    serveKnotportProfile: (profileId: string) => void
    getConnectorCloud: () => Pick<
      ConnectorCloud,
      'accountChanged' | 'signOutStarted' | 'signOutFinished' | 'signedIn'
    > | null
  },
  relay: Pick<KnotportdRelay, 'accountChanged' | 'signOutStarted'>,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  /** The profile knotportd serves, chosen at startup. */
  profileId = knotportdServedProfileId()
): void {
  if (profileId) {
    runtime.serveKnotportProfile(profileId)
  }
  // The knotportd behind the local Tauri window runs as the person on their Mac, so it opens their browser like Electron's main.
  const localDesktop = isTauriLocalDesktopProcess()
  const account = new KnotportAccountService({
    openBrowser: localDesktop
      ? openInDefaultBrowser
      : async () => {
          throw new Error(
            'This server has no browser. Sign it in from a paired client or `knotport auth login`.'
          )
        },
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => runtime.bots,
      profileId: () => profileId
    }),
    // A sign-out or switch on this server stops its relay, connector and events at once, as on the desktop.
    hooks: {
      onAuthMutation: () => {
        relay.accountChanged()
        runtime.getConnectorCloud()?.accountChanged()
        runtimeCloudEvents(runtime)?.accountChanged()
        broadcastToDesktopHost(KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
        refreshActivePeopleAccount()
      },
      onSignedIn: () => {
        runtime.getConnectorCloud()?.signedIn()
        activeBotDirectorySignedIn()
      },
      onBeforeSignOut: () => {
        relay.signOutStarted()
        runtime.getConnectorCloud()?.signOutStarted()
        runtimeCloudEvents(runtime)?.signOutStarted()
        return Promise.all([leaveActivePeopleServices(), withdrawHostBadges()]).then(
          () => undefined
        )
      },
      onAfterSignOut: () => {
        runtime.getConnectorCloud()?.signOutFinished()
        runtimeCloudEvents(runtime)?.signOutFinished()
        broadcastToDesktopHost(KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
        refreshActivePeopleAccount()
      }
    }
  })
  knotportdDesktopHostHooks()?.account(account, registerCleanup)
  const server = new KnotportServerSignIn({ account })
  installKnotportServerSignIn(server)
  server.startDailyRefresh()
  registerCleanup(scheduleTeamPolicyRefresh(account))
  // A rotation saved only in memory would be replayed after restart and end the session family.
  getAppEnvironment().onWillQuit(flushUnsavedCloudSessions)
  registerCleanup(() => installKnotportServerSignIn(null))
  // No browser here: Google sign-in prints its link and takes the pasted address, or a paired desktop's.
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
  installUcpService(async () => {
    const { createDesktopUcpService } = await import('../ucp/desktop-ucp-service')
    return createDesktopUcpService()
  })
  registerCleanup(() => installUcpService(null))
}
