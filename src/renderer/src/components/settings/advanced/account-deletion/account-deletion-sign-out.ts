import type { KnotportProfileAuthStatus } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import { useAppStore } from '@/store/index'

/** The profile and the account signed in on it. Null while nobody is signed in. */
export function signedInAccountId(auth: KnotportProfileAuthStatus | null): string | null {
  const userId = auth?.cloud?.userId
  return userId ? JSON.stringify([auth.activeProfileId, userId]) : null
}

export function currentAccountId(): string | null {
  return signedInAccountId(useAppStore.getState().knotportProfileAuthStatus)
}

/**
 * Asks the main process, as the store's own refresh drops the answer when its state changed meanwhile.
 * Undefined when there is no answer.
 */
async function askSignedInAccountId(): Promise<string | null | undefined> {
  try {
    return signedInAccountId(await window.api.knotportProfiles.authStatus())
  } catch (error) {
    console.error('Failed to ask who is signed in:', error)
    return undefined
  }
}

/** Signs `account` out. Someone else who has signed in since stays signed in. */
export async function signOutAccount(
  account: string
): Promise<'signed-out' | 'still-signed-in' | 'someone-else'> {
  const { fetchKnotportProfileAuthStatus, signOutCurrentKnotportProfile } = useAppStore.getState()
  // Signing out takes whoever is signed in, so the main process and this window must both name `account`.
  const answer = await askSignedInAccountId()
  const current = currentAccountId()
  if (answer !== undefined && answer !== current) {
    // One of them has yet to hear of a change.
    await fetchKnotportProfileAuthStatus()
  }
  if ([answer, current].some((id) => id && id !== account)) {
    return 'someone-else'
  }
  // Deleting may already have ended the session, and signing out now could cancel a new sign-in.
  if (answer === null || current === null) {
    return 'signed-out'
  }
  if (answer === undefined) {
    return 'still-signed-in'
  }
  const result = await signOutCurrentKnotportProfile({ suppressSuccessToast: true })
  if (result && result.auth.state !== 'connected') {
    return 'signed-out'
  }
  return result && signedInAccountId(result.auth) !== account ? 'someone-else' : 'still-signed-in'
}
