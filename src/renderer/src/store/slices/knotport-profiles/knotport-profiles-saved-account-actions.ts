import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  ConnectCurrentKnotportProfileResult,
  KnotportAccountPortalOpenResult,
  KnotportAccountPortalSection,
  SavedKnotportAccountSummary,
  SignOutKnotportAccountResult,
  SwitchKnotportAccountResult
} from '../../../../../shared/knotport-profiles/knotport-profiles'
import type { AppState } from '../../types'

export type KnotportProfilesSavedAccountActions = {
  connectAnotherKnotportAccount: () => Promise<ConnectCurrentKnotportProfileResult | null>
  fetchSavedKnotportAccounts: () => Promise<SavedKnotportAccountSummary[]>
  switchKnotportAccount: (userId: string) => Promise<SwitchKnotportAccountResult | null>
  signOutKnotportAccount: (
    userId: string,
    options?: { suppressSuccessToast?: boolean }
  ) => Promise<SignOutKnotportAccountResult | null>
  openKnotportAccountPortal: (
    section?: KnotportAccountPortalSection
  ) => Promise<KnotportAccountPortalOpenResult | null>
}

export function createKnotportProfilesSavedAccountActions(
  set: Parameters<StateCreator<AppState, [], [], KnotportProfilesSavedAccountActions>>[0],
  get: Parameters<StateCreator<AppState, [], [], KnotportProfilesSavedAccountActions>>[1],
  bumpSignOutEpoch: () => void
): KnotportProfilesSavedAccountActions {
  return {
    connectAnotherKnotportAccount: async () => {
      return get().connectCurrentKnotportProfile({ prompt: 'login' })
    },

    fetchSavedKnotportAccounts: async () => {
      try {
        if (typeof window.api.knotportProfiles.listSavedAccounts !== 'function') {
          return get().savedKnotportAccounts
        }
        const accounts = await window.api.knotportProfiles.listSavedAccounts()
        set({ savedKnotportAccounts: accounts })
        return accounts
      } catch (err) {
        console.error('Failed to fetch saved Knotport accounts:', err)
        return get().savedKnotportAccounts
      }
    },

    switchKnotportAccount: async (userId) => {
      try {
        const result = await window.api.knotportProfiles.switchKnotportAccount({ userId })
        set({
          knotportProfileAuthStatus: result.auth,
          savedKnotportAccounts: result.savedAccounts,
          ...(result.status === 'switched' || result.status === 'already-active'
            ? {
                activeKnotportProfileId: result.activeProfileId,
                knotportProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate(
              'settings.knotportAccount.reconnectSavedAccount',
              'Session expired. Sign in again to use this account.'
            )
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate('settings.knotportAccount.switchFailed', 'Could not switch account'),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to switch Knotport account:', err)
        toast.error(
          translate('settings.knotportAccount.switchFailed', 'Could not switch account'),
          { description: err instanceof Error ? err.message : String(err) }
        )
        return null
      }
    },

    signOutKnotportAccount: async (userId, options) => {
      bumpSignOutEpoch()
      try {
        const result = await window.api.knotportProfiles.signOutKnotportAccount({ userId })
        set({
          activeKnotportProfileId: result.activeProfileId,
          knotportProfiles: result.profiles,
          knotportProfileAuthStatus: result.auth,
          savedKnotportAccounts: result.savedAccounts
        })
        if (!options?.suppressSuccessToast) {
          if (result.status === 'switched' && result.auth.cloud) {
            toast.success(
              translate(
                'settings.knotportAccount.switchedAfterSignOut',
                'Signed out and switched to {{account}}',
                { account: result.auth.cloud.displayName || result.auth.cloud.email }
              )
            )
          } else {
            toast.success(
              translate('auto.store.slices.knotport.profiles.a37b5e6d37', 'Signed out of Knotport')
            )
          }
        }
        return result
      } catch (err) {
        console.error('Failed to sign out Knotport account:', err)
        toast.error(
          translate('auto.store.slices.knotport.profiles.83600521e7', 'Failed to sign out'),
          { description: err instanceof Error ? err.message : String(err) }
        )
        return null
      }
    },

    openKnotportAccountPortal: async (section = 'account') => {
      try {
        const result = await window.api.knotportProfiles.openAccountPortal({ section })
        if (result.status === 'failed') {
          toast.error(
            translate(
              'settings.knotportAccount.openPortalFailed',
              'Could not open knotport.com in your browser'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to open Knotport account portal:', err)
        return null
      }
    }
  }
}
