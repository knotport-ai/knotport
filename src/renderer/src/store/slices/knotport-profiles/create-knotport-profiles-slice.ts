import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  KnotportCloudSignInProgress,
  KnotportProfileAuthStatus,
  KnotportProfileSummary,
  SavedKnotportAccountSummary,
  SwitchKnotportProfileResult,
  TransferKnotportProfileProjectArgs,
  TransferKnotportProfileProjectResult
} from '../../../../../shared/knotport-profiles/knotport-profiles'
import type { AppState } from '../../types'
import {
  createKnotportProfilesAuthActions,
  type KnotportProfilesAuthActions
} from './knotport-profiles-auth-actions'

export type KnotportProfilesSlice = KnotportProfilesAuthActions & {
  knotportProfiles: KnotportProfileSummary[]
  activeKnotportProfileId: string | null
  knotportProfileAuthStatus: KnotportProfileAuthStatus | null
  savedKnotportAccounts: SavedKnotportAccountSummary[]
  knotportProfileSignInProgress: KnotportCloudSignInProgress | null
  knotportProfilesMultiProfileUi: boolean
  knotportProfilesLoading: boolean
  knotportProfileSwitching: boolean
  fetchKnotportProfiles: () => Promise<void>
  fetchKnotportProfileAuthStatus: () => Promise<KnotportProfileAuthStatus | null>
  createLocalKnotportProfile: (name?: string) => Promise<KnotportProfileSummary | null>
  switchKnotportProfile: (profileId: string) => Promise<SwitchKnotportProfileResult | null>
  transferKnotportProfileProject: (
    args: TransferKnotportProfileProjectArgs
  ) => Promise<TransferKnotportProfileProjectResult | null>
}

export const createKnotportProfilesSlice: StateCreator<AppState, [], [], KnotportProfilesSlice> = (
  set,
  get,
  api
) => ({
  knotportProfiles: [],
  activeKnotportProfileId: null,
  knotportProfileAuthStatus: null,
  savedKnotportAccounts: [],
  knotportProfileSignInProgress: null,
  knotportProfilesMultiProfileUi: false,
  knotportProfilesLoading: false,
  knotportProfileSwitching: false,

  fetchKnotportProfiles: async () => {
    set({ knotportProfilesLoading: true })
    try {
      const [state, authStatus, savedAccounts] = await Promise.all([
        window.api.knotportProfiles.list(),
        window.api.knotportProfiles.authStatus(),
        typeof window.api.knotportProfiles.listSavedAccounts === 'function'
          ? window.api.knotportProfiles.listSavedAccounts().catch(() => null)
          : Promise.resolve(null)
      ])
      const existingSaved = get().savedKnotportAccounts
      const nextSaved =
        savedAccounts === null
          ? existingSaved
          : savedAccounts.length === 0 &&
              authStatus.cloud &&
              existingSaved.some((account) => account.userId === authStatus.cloud?.userId)
            ? existingSaved
            : savedAccounts
      set({
        activeKnotportProfileId: state.activeProfileId,
        knotportProfiles: state.profiles,
        knotportProfilesMultiProfileUi: state.multiProfileUi,
        knotportProfileAuthStatus: authStatus,
        savedKnotportAccounts: nextSaved,
        knotportProfilesLoading: false
      })
    } catch (err) {
      console.error('Failed to fetch Knotport profiles:', err)
      set({ knotportProfilesLoading: false })
    }
  },

  fetchKnotportProfileAuthStatus: async () => {
    try {
      const [authStatus, savedAccounts] = await Promise.all([
        window.api.knotportProfiles.authStatus(),
        typeof window.api.knotportProfiles.listSavedAccounts === 'function'
          ? window.api.knotportProfiles.listSavedAccounts().catch(() => null)
          : Promise.resolve(null)
      ])
      const existingSaved = get().savedKnotportAccounts
      const nextSaved =
        savedAccounts === null
          ? existingSaved
          : savedAccounts.length === 0 &&
              authStatus.cloud &&
              existingSaved.some((account) => account.userId === authStatus.cloud?.userId)
            ? existingSaved
            : savedAccounts
      set({
        knotportProfileAuthStatus: authStatus,
        savedKnotportAccounts: nextSaved
      })
      return authStatus
    } catch (err) {
      console.error('Failed to fetch Knotport profile auth status:', err)
      return null
    }
  },

  createLocalKnotportProfile: async (name) => {
    try {
      const state = await window.api.knotportProfiles.createLocal({ name })
      set({
        activeKnotportProfileId: state.activeProfileId,
        knotportProfiles: state.profiles
      })
      void get().fetchKnotportProfileAuthStatus()
      return state.profile
    } catch (err) {
      console.error('Failed to create Knotport profile:', err)
      toast.error(
        translate('auto.store.slices.knotport.profiles.612f7f6861', 'Failed to create profile'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  },

  ...createKnotportProfilesAuthActions(set, get, api),

  switchKnotportProfile: async (profileId) => {
    if (!profileId || profileId === get().activeKnotportProfileId) {
      return { status: 'already-active' }
    }
    set({ knotportProfileSwitching: true })
    try {
      const result = await window.api.knotportProfiles.switchProfile({ profileId })
      if (result?.status !== 'relaunching') {
        // Only actual relaunch locks switcher; stale already-active answers must unlock it.
        set({ knotportProfileSwitching: false })
      }
      return result
    } catch (err) {
      console.error('Failed to switch Knotport profile:', err)
      set({ knotportProfileSwitching: false })
      toast.error(
        translate('auto.store.slices.knotport.profiles.7d4bc516ee', 'Failed to switch profile'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  },

  transferKnotportProfileProject: async (args) => {
    try {
      const result = await window.api.knotportProfiles.transferProject(args)
      if (result.status === 'duplicate-target') {
        toast.error(
          translate(
            'auto.store.slices.knotport.profiles.f518e89aa5',
            'Project already exists in that profile'
          )
        )
      }
      if (result.status === 'transferred' && result.willRelaunch) {
        set({ knotportProfileSwitching: true })
      }
      return result
    } catch (err) {
      console.error('Failed to transfer Knotport profile project:', err)
      toast.error(
        translate('auto.store.slices.knotport.profiles.f03ae7f27b', 'Failed to transfer project'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  }
})
