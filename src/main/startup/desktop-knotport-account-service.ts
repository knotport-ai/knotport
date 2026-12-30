import { withdrawHostBadges } from '../runtime/gateway/host-badge-reporter'
import { resetListeningAccount } from '../speech/listening/account'
import {
  activeBotDirectorySignedIn,
  refreshActivePeopleAccount,
  leaveActivePeopleServices
} from '../people/chat/chat-service-slot'
import { KnotportAccountService } from '../knotport-profiles/knotport-account-service'
import { botAccountSwitchBlocker } from '../bots/bot-account-switch-blocker'
import {
  mainProcessConnectorCloud,
  refreshSharedBotHosts
} from './cloud-startup/main-process-connector-startup'
import { mainProcessCloudEvents } from './cloud-startup/main-process-cloud-events-startup'
import { mainProcessState as state } from './main-process-state'
import { redeclarePairedDesktopAccounts } from '../ipc/runtime-environments/connections/runtime-environment-request-connections'
import { broadcastKnotportProfileAuthStatusChanged } from '../ipc/profiles/knotport-profile-auth-status-broadcast'
import { scheduleTeamPolicyRefresh } from '../knotport-profiles/cloud-auth/team-policy-refresh'

export function createDesktopKnotportAccountService(
  openBrowser: (url: string) => Promise<void>
): KnotportAccountService {
  const account = new KnotportAccountService({
    openBrowser,
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => state.core.runtime?.bots ?? null,
      profileId: () => state.activeKnotportProfile?.profile.id ?? null
    }),
    hooks: {
      onAuthMutation: () => {
        // An auth change retries relay installation after launch-time failure.
        state.core.relayHost?.accountChanged()
        mainProcessConnectorCloud()?.accountChanged()
        mainProcessCloudEvents()?.accountChanged()
        refreshSharedBotHosts()
        redeclarePairedDesktopAccounts()
        broadcastKnotportProfileAuthStatusChanged()
        refreshActivePeopleAccount()
      },
      onSignedIn: () => {
        state.deepLinks.bindAccount(account.getAuthStatus().cloud?.userId ?? null)
        void resetListeningAccount()
        mainProcessConnectorCloud()?.signedIn()
        activeBotDirectorySignedIn()
      },
      // Only sign-out fences paired phones; reasonless quit/relaunch must not look like logout.
      onBeforeSignOut: () => {
        state.deepLinks.endSession()
        state.core.relayHost?.signOutStarted()
        mainProcessConnectorCloud()?.signOutStarted()
        mainProcessCloudEvents()?.signOutStarted()
        // Sharing hides now, not once the logout request returns.
        refreshSharedBotHosts()
        return Promise.all([
          resetListeningAccount(),
          leaveActivePeopleServices(),
          withdrawHostBadges()
        ]).then(() => undefined)
      },
      onAfterSignOut: () => {
        state.deepLinks.endSession()
        broadcastKnotportProfileAuthStatusChanged()
        mainProcessConnectorCloud()?.signOutFinished()
        mainProcessCloudEvents()?.signOutFinished()
        refreshSharedBotHosts()
        redeclarePairedDesktopAccounts()
        refreshActivePeopleAccount()
      }
    }
  })
  state.core.stopTeamPolicyRefresh?.()
  state.core.stopTeamPolicyRefresh = scheduleTeamPolicyRefresh(account)
  return account
}
