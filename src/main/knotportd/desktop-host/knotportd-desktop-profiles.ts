// Knotport account channels for the local Tauri window, served from knotportd's own account service.
import {
  KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '../../../shared/knotport-profiles/knotport-profiles'
import { isKnotportCloudConsoleSection } from '../../../shared/knotport-cloud-console'
import type { KnotportAccountService } from '../../knotport-profiles/knotport-account-service'
import { getKnotportProfileListState } from '../../knotport-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../knotport-profiles/profile-ui-scope'
import {
  cancelKnotportCloudSignIn,
  getKnotportCloudSignInProgress,
  onKnotportCloudSignInProgressChanged
} from '../../knotport-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { onKnotportCloudSessionInvalidated } from '../../knotport-profiles/cloud-session/profile-cloud-session-invalidation'
import { registerKnotportMultiAccountHandlers } from '../../ipc/profiles/knotport-profile-multi-account-handlers'
import { broadcastToDesktopHost, type DesktopIpcHost } from './desktop-ipc-host'

const KNOTPORT_PROFILE_ORG_MEMBER_CHANNELS = [
  'knotportProfiles:orgMembersList',
  'knotportProfiles:orgMemberInvite',
  'knotportProfiles:orgInviteRevoke',
  'knotportProfiles:orgMemberChangeRole',
  'knotportProfiles:orgMemberRemove'
] as const

function broadcastDesktopAuthStatusChanged(): void {
  broadcastToDesktopHost(KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
}

function orgIdFromUnknown(args: unknown): string {
  const orgId =
    args && typeof args === 'object' && 'orgId' in args && typeof args.orgId === 'string'
      ? args.orgId.trim()
      : ''
  if (!orgId) {
    throw new Error('invalid_knotport_profile_org_selection')
  }
  return orgId
}

export function registerDesktopKnotportProfileChannels(
  host: DesktopIpcHost,
  account: KnotportAccountService
): () => void {
  host.handle('knotportProfiles:list', () => ({
    ...getKnotportProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))
  host.handle('knotportProfiles:authStatus', () => account.getAuthStatus())
  host.handle('knotportProfiles:listSavedAccounts', () => account.listSavedAccounts())
  host.handle('knotportProfiles:signInProgress', () => getKnotportCloudSignInProgress())
  host.handle('knotportProfiles:cancelSignIn', () => cancelKnotportCloudSignIn())
  host.handle('knotportProfiles:refreshAuth', () => account.refreshAuth())
  host.handle('knotportProfiles:signOutCurrent', () => account.signOut())
  host.handle('knotportProfiles:selectOrg', (_event, args: unknown) =>
    account.selectOrg(orgIdFromUnknown(args))
  )
  host.handle('knotportProfiles:openCloudConsole', (_event, args: unknown) => {
    const section = args && typeof args === 'object' && 'section' in args ? args.section : undefined
    if (!isKnotportCloudConsoleSection(section)) {
      return { status: 'failed', error: 'invalid_knotport_cloud_console_section' }
    }
    return account.openConsole(section)
  })
  registerKnotportMultiAccountHandlers(account, host)
  host.handleLazy(KNOTPORT_PROFILE_ORG_MEMBER_CHANNELS, async (ipc) => {
    const { registerKnotportProfileOrgMemberHandlers } =
      await import('../../ipc/profiles/knotport-profile-org-members-handlers')
    registerKnotportProfileOrgMemberHandlers(ipc)
  })
  const stopInvalidation = onKnotportCloudSessionInvalidated(broadcastDesktopAuthStatusChanged)
  const stopProgress = onKnotportCloudSignInProgressChanged((progress) =>
    host.broadcast(KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, progress)
  )
  return () => {
    stopInvalidation()
    stopProgress()
  }
}
