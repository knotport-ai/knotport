import { useAppStore } from '@/store/index'
import type { KnotportProfileAuthStatus } from '../../../../../shared/knotport-profiles/knotport-profiles'

/** Why the current profile is invited to sign in: it never signed in here, or its session expired. */
export type SignedOutAccountReason = 'sign-in' | 'reconnect'

/** Why to invite the current profile to sign in, or null when an invitation could not help. */
export function signedOutAccountReason(
  status: KnotportProfileAuthStatus | null | undefined
): SignedOutAccountReason | null {
  // Builds without sign-in have nothing to offer, and managed devices sign in through their own gate.
  if (status?.configured !== true || status.managedGate?.managed) {
    return null
  }
  if (status.state === 'local') {
    return 'sign-in'
  }
  if (status.state === 'reconnect-required') {
    return 'reconnect'
  }
  return null
}

export function useSignedOutAccountReason(): SignedOutAccountReason | null {
  return useAppStore((state) => signedOutAccountReason(state.knotportProfileAuthStatus))
}
