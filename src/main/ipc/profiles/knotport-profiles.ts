import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  KnotportCloudSignInProgress,
  KnotportProfileAuthStatus,
  KnotportProfileListResult,
  SavedKnotportAccountSummary
} from '../../../shared/knotport-profiles/knotport-profiles'
import { getKnotportProfileListState } from '../../knotport-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../knotport-profiles/profile-ui-scope'
import type { KnotportAccountService } from '../../knotport-profiles/knotport-account-service'
import { onKnotportCloudSessionInvalidated } from '../../knotport-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastKnotportProfileAuthStatusChanged,
  broadcastKnotportProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './knotport-profile-auth-status-broadcast'
import {
  getKnotportCloudSignInProgress,
  onKnotportCloudSignInProgressChanged
} from '../../knotport-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterKnotportProfileHandlersOptions } from './knotport-profile-action-handlers'
import type { LocalProfileCardHandlerDeps } from './local-profile-card-handlers'

export type KnotportProfileIpcOptions = RegisterKnotportProfileHandlersOptions &
  LocalProfileCardHandlerDeps

const KNOTPORT_PROFILE_ACTION_IPC_CHANNELS = [
  'knotportProfiles:createLocal',
  'knotportProfiles:switch',
  'knotportProfiles:transferProject',
  'knotportProfiles:findProjectProfiles',
  'knotportProfiles:connectCurrent',
  'knotportProfiles:connectAnotherAccount',
  'knotportProfiles:switchAccount',
  'knotportProfiles:signOutAccount',
  'knotportProfiles:openAccountPortal',
  'knotportProfiles:cancelSignIn',
  'knotportProfiles:createCloudLinked',
  'knotportProfiles:refreshAuth',
  'knotportProfiles:signOutCurrent',
  'knotportProfiles:selectOrg',
  'knotportProfiles:openCloudConsole'
] as const

const KNOTPORT_PROFILE_ORG_MEMBER_IPC_CHANNELS = [
  'knotportProfiles:orgMembersList',
  'knotportProfiles:orgMemberInvite',
  'knotportProfiles:orgInviteRevoke',
  'knotportProfiles:orgMemberChangeRole',
  'knotportProfiles:orgMemberRemove'
] as const

const KNOTPORT_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS = [
  'knotportProfiles:accountDeletionPreview',
  'knotportProfiles:accountDeletionStart'
] as const

const PROFILE_CARD_IPC_CHANNELS = [
  'profileCard:scanLocalAgentMarkdown',
  'profileCard:getLocalProfileCard',
  'profileCard:saveLocalProfileCard',
  'profileCard:buildWithAgent',
  'profileCard:clearLocalProfileCard'
] as const

export function registerKnotportProfileHandlers(
  store: Store,
  knotportAccount: KnotportAccountService,
  options: KnotportProfileIpcOptions = {}
): void {
  ipcMain.handle('knotportProfiles:list', (): KnotportProfileListResult => ({
    ...getKnotportProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))

  ipcMain.handle('knotportProfiles:authStatus', (): Promise<KnotportProfileAuthStatus> =>
    knotportAccount.getAuthStatusAsync()
  )

  ipcMain.handle('knotportProfiles:listSavedAccounts', (): Promise<SavedKnotportAccountSummary[]> =>
    knotportAccount.listSavedAccounts()
  )

  ipcMain.handle('knotportProfiles:signInProgress', (): KnotportCloudSignInProgress | null =>
    getKnotportCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  onKnotportCloudSessionInvalidated(broadcastKnotportProfileAuthStatusChanged)
  broadcastTeamPolicyChanges()
  onKnotportCloudSignInProgressChanged(broadcastKnotportProfileSignInProgressChanged)

  registerLazyIpcHandleGroup(KNOTPORT_PROFILE_ACTION_IPC_CHANNELS, async (ipc) => {
    const { registerKnotportProfileActionHandlers } =
      await import('./knotport-profile-action-handlers')
    registerKnotportProfileActionHandlers(store, knotportAccount, options, ipc)
  })

  registerLazyIpcHandleGroup(KNOTPORT_PROFILE_ORG_MEMBER_IPC_CHANNELS, async (ipc) => {
    const { registerKnotportProfileOrgMemberHandlers } =
      await import('./knotport-profile-org-members-handlers')
    registerKnotportProfileOrgMemberHandlers(ipc)
  })

  registerLazyIpcHandleGroup(KNOTPORT_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS, async (ipc) => {
    const { registerKnotportProfileAccountDeletionHandlers } =
      await import('./knotport-profile-account-deletion-handlers')
    registerKnotportProfileAccountDeletionHandlers(knotportAccount, ipc)
  })

  registerLazyIpcHandleGroup(PROFILE_CARD_IPC_CHANNELS, async (ipc) => {
    const { registerLocalProfileCardHandlers } = await import('./local-profile-card-handlers')
    registerLocalProfileCardHandlers(store, ipc, {
      getAgentEnvResolvers: options.getAgentEnvResolvers,
      getRateLimits: options.getRateLimits
    })
  })
}
