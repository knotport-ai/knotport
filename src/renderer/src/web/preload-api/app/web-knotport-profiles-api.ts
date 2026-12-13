import type { PreloadApi } from '../../../../../preload/api-types'
import {
  DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
  createDefaultLocalKnotportProfile
} from '../../../../../shared/knotport-profiles/knotport-profiles'
import {
  normalizeLocalProfileCard,
  type LocalProfileCard
} from '../../../../../shared/knotport-profiles/local-profile-card'
import { noopUnsubscribe } from '../web-storage'

let webLocalProfileCard: LocalProfileCard | null = null

export function createWebKnotportProfilesApi(): Partial<PreloadApi> {
  const webKnotportProfileAuthStatus = () =>
    Promise.resolve({
      activeProfileId: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
      configured: false,
      state: 'unconfigured' as const,
      persistence: 'none' as const,
      setupMessage: 'Knotport Cloud sign-in is not available in the browser fallback.'
    })
  return {
    knotportProfiles: {
      list: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
          profiles: [createDefaultLocalKnotportProfile(0)],
          multiProfileUi: false
        }),
      authStatus: webKnotportProfileAuthStatus,
      onAuthStatusChanged: () => noopUnsubscribe,
      onSignInProgressChanged: () => noopUnsubscribe,
      createLocal: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
          profiles: [createDefaultLocalKnotportProfile(0)],
          profile: createDefaultLocalKnotportProfile(0)
        }),
      createCloudLinked: async () => ({
        status: 'unconfigured',
        auth: await webKnotportProfileAuthStatus()
      }),
      switchProfile: () => Promise.resolve({ status: 'already-active' }),
      transferProject: (args) =>
        Promise.resolve({
          status: 'duplicate-target',
          sourceProfileId: args.sourceProfileId,
          targetProfileId: args.targetProfileId,
          sourceRepoId: args.repoId,
          duplicateRepoId: args.repoId
        }),
      findProjectProfiles: async () => ({ projects: [] }),
      connectCurrent: async () => ({
        status: 'unconfigured',
        auth: await webKnotportProfileAuthStatus()
      }),
      connectAnotherAccount: async () => ({
        status: 'unconfigured',
        auth: await webKnotportProfileAuthStatus()
      }),
      listSavedAccounts: async () => [],
      switchKnotportAccount: async () => ({
        status: 'failed',
        auth: await webKnotportProfileAuthStatus(),
        savedAccounts: [],
        error: ''
      }),
      signOutKnotportAccount: async () => ({
        status: 'signed-out',
        auth: await webKnotportProfileAuthStatus(),
        savedAccounts: [],
        activeProfileId: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
        profiles: [createDefaultLocalKnotportProfile(0)]
      }),
      openAccountPortal: async () => ({
        status: 'failed',
        error: ''
      }),
      signInProgress: async () => null,
      cancelSignIn: async () => {},
      refreshAuth: async () => ({
        status: 'unconfigured',
        auth: await webKnotportProfileAuthStatus()
      }),
      signOutCurrent: async () => ({
        status: 'signed-out',
        auth: await webKnotportProfileAuthStatus(),
        activeProfileId: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
        profiles: [createDefaultLocalKnotportProfile(0)]
      }),
      selectOrg: async () => ({
        status: 'unconfigured',
        auth: await webKnotportProfileAuthStatus()
      }),
      orgMembersList: async () => ({ status: 'unconfigured' }),
      orgMemberInvite: async () => ({ status: 'unconfigured' }),
      orgInviteRevoke: async () => ({ status: 'unconfigured' }),
      orgMemberChangeRole: async () => ({ status: 'unconfigured' }),
      orgMemberRemove: async () => ({ status: 'unconfigured' }),
      openCloudConsole: async () => ({ status: 'unconfigured' }),
      accountDeletionPreview: async () => ({ status: 'unconfigured' }),
      accountDeletionStart: async () => ({
        status: 'failed',
        error: '',
        errorCode: 'unconfigured'
      })
    },
    profileCard: {
      scanLocalAgentMarkdown: async () => ({ scannedAt: Date.now(), sources: [] }),
      getLocalProfileCard: async () => webLocalProfileCard,
      saveLocalProfileCard: async (args) => {
        webLocalProfileCard = normalizeLocalProfileCard(args)
        return webLocalProfileCard
      },
      clearLocalProfileCard: async () => {
        webLocalProfileCard = null
      },
      buildWithAgent: async () => ({
        card: webLocalProfileCard,
        builtBy: 'failed',
        fallbackReason: 'Local agent synthesis is only available in the desktop app.'
      })
    }
  }
}
