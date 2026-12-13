import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  ConnectCurrentKnotportProfileResult,
  ConnectKnotportAccountArgs,
  CreateCloudLinkedKnotportProfileResult,
  RefreshCurrentKnotportProfileAuthResult,
  SelectKnotportProfileOrgResult,
  SignOutCurrentKnotportProfileResult
} from '../../../../../shared/knotport-profiles/knotport-profiles'
import type { AppState } from '../../types'
import {
  createKnotportProfilesSavedAccountActions,
  type KnotportProfilesSavedAccountActions
} from './knotport-profiles-saved-account-actions'

export type KnotportProfilesAuthActions = KnotportProfilesSavedAccountActions & {
  createCloudLinkedKnotportProfile: (args: {
    orgId?: string
    name?: string
  }) => Promise<CreateCloudLinkedKnotportProfileResult | null>
  connectCurrentKnotportProfile: (
    args?: ConnectKnotportAccountArgs
  ) => Promise<ConnectCurrentKnotportProfileResult | null>
  refreshCurrentKnotportProfileAuth: () => Promise<RefreshCurrentKnotportProfileAuthResult | null>
  signOutCurrentKnotportProfile: (options?: {
    suppressSuccessToast?: boolean
  }) => Promise<SignOutCurrentKnotportProfileResult | null>
  selectKnotportProfileOrg: (orgId: string) => Promise<SelectKnotportProfileOrgResult | null>
}

export const createKnotportProfilesAuthActions: StateCreator<
  AppState,
  [],
  [],
  KnotportProfilesAuthActions
> = (set, get) => {
  let nextConnectAttempt = 0
  let appliedConnectAttempt = 0
  const bumpSignOutEpoch = (): void => {
    nextConnectAttempt += 1
    appliedConnectAttempt = nextConnectAttempt
  }

  return {
    ...createKnotportProfilesSavedAccountActions(set, get, bumpSignOutEpoch),

    createCloudLinkedKnotportProfile: async (args) => {
      try {
        const result = await window.api.knotportProfiles.createCloudLinked(args)
        set({
          knotportProfileAuthStatus: result.auth,
          ...(result.status === 'created'
            ? {
                activeKnotportProfileId: result.activeProfileId,
                knotportProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'created') {
          toast.success(
            translate('auto.store.slices.knotport.profiles.319d7cf39b', 'Cloud profile created')
          )
        } else if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.knotport.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.knotport.profiles.f0c9e11a6d',
              'Failed to create cloud profile'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to create Knotport cloud profile:', err)
        toast.error(
          translate(
            'auto.store.slices.knotport.profiles.f0c9e11a6d',
            'Failed to create cloud profile'
          ),
          { description: err instanceof Error ? err.message : String(err) }
        )
        return null
      }
    },

    connectCurrentKnotportProfile: async (args) => {
      const attempt = ++nextConnectAttempt
      try {
        const result =
          args?.prompt === 'login' &&
          typeof window.api.knotportProfiles.connectAnotherAccount === 'function'
            ? await window.api.knotportProfiles.connectAnotherAccount()
            : await window.api.knotportProfiles.connectCurrent(args)
        if (attempt < appliedConnectAttempt) {
          return result
        }
        const previousUserId = get().knotportProfileAuthStatus?.cloud?.userId
        const alreadyConnected = get().knotportProfileAuthStatus?.state === 'connected'
        const savedAccounts =
          typeof window.api.knotportProfiles.listSavedAccounts === 'function'
            ? await window.api.knotportProfiles.listSavedAccounts().catch(() => null)
            : null
        set({
          knotportProfileAuthStatus: result.auth,
          ...(savedAccounts ? { savedKnotportAccounts: savedAccounts } : {}),
          ...(result.status === 'connected'
            ? {
                activeKnotportProfileId: result.activeProfileId,
                knotportProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'connected') {
          appliedConnectAttempt = attempt
          if (!alreadyConnected || result.auth.cloud?.userId !== previousUserId) {
            toast.success(
              translate('auto.store.slices.knotport.profiles.9fcb07a796', 'Profile connected')
            )
          }
        } else if (result.status === 'unconfigured') {
          toast.error(
            translate(
              'auto.store.slices.knotport.profiles.8b8fa73174',
              'Knotport Cloud sign-in is not configured'
            ),
            { description: result.auth.setupMessage }
          )
        } else if (result.status === 'timed-out' && !alreadyConnected) {
          toast.error(
            translate('auto.store.slices.knotport.profiles.signInTimedOut', 'Sign-in timed out')
          )
        } else if (
          result.status === 'failed' &&
          !alreadyConnected &&
          result.auth.state !== 'connected'
        ) {
          toast.error(
            translate(
              'auto.store.slices.knotport.profiles.33290e88ed',
              'Failed to connect profile'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to connect Knotport profile:', err)
        if (
          attempt >= appliedConnectAttempt &&
          get().knotportProfileAuthStatus?.state !== 'connected'
        ) {
          toast.error(
            translate(
              'auto.store.slices.knotport.profiles.33290e88ed',
              'Failed to connect profile'
            ),
            { description: err instanceof Error ? err.message : String(err) }
          )
        }
        return null
      }
    },

    refreshCurrentKnotportProfileAuth: async () => {
      try {
        const result = await window.api.knotportProfiles.refreshAuth()
        set({
          knotportProfileAuthStatus: result.auth,
          ...(result.status === 'refreshed'
            ? {
                activeKnotportProfileId: result.activeProfileId,
                knotportProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.knotport.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.knotport.profiles.2f6c78a039',
              'Failed to refresh profile auth'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to refresh Knotport profile auth:', err)
        toast.error(
          translate(
            'auto.store.slices.knotport.profiles.2f6c78a039',
            'Failed to refresh profile auth'
          ),
          { description: err instanceof Error ? err.message : String(err) }
        )
        return null
      }
    },

    signOutCurrentKnotportProfile: async (options) => {
      bumpSignOutEpoch()
      try {
        const result = await window.api.knotportProfiles.signOutCurrent()
        set({
          activeKnotportProfileId: result.activeProfileId,
          knotportProfiles: result.profiles,
          knotportProfileAuthStatus: result.auth,
          savedKnotportAccounts: []
        })
        if (!options?.suppressSuccessToast && result.auth.state !== 'connected') {
          toast.success(
            translate('auto.store.slices.knotport.profiles.a37b5e6d37', 'Signed out of Knotport')
          )
        }
        return result
      } catch (err) {
        console.error('Failed to sign out of Knotport profile:', err)
        toast.error(
          translate('auto.store.slices.knotport.profiles.83600521e7', 'Failed to sign out'),
          { description: err instanceof Error ? err.message : String(err) }
        )
        return null
      }
    },

    selectKnotportProfileOrg: async (orgId) => {
      try {
        const result = await window.api.knotportProfiles.selectOrg({ orgId })
        set({
          knotportProfileAuthStatus: result.auth,
          ...(result.status === 'selected'
            ? {
                activeKnotportProfileId: result.activeProfileId,
                knotportProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.knotport.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.knotport.profiles.76deec8f58',
              'Failed to switch organization'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to switch Knotport profile org:', err)
        toast.error(
          translate(
            'auto.store.slices.knotport.profiles.76deec8f58',
            'Failed to switch organization'
          ),
          { description: err instanceof Error ? err.message : String(err) }
        )
        return null
      }
    }
  }
}
