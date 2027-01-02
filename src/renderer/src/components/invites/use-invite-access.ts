import { useSignedOutAccountReason } from '@/components/knotport-profiles/signed-out/signed-out-account-state'
import { useAppStore } from '@/store'
import type { AccountId } from '../../../../shared/conversations/people'
import type { InviteError } from '../../../../shared/invites/invite-view'
import { usePeople } from '../people/use-people'
import { useInviteSession, type InviteSession } from './invite-session'

/** Whether this window can ask about invites, and for which account. */
export type InviteAccess =
  | { state: 'ready'; accountId: AccountId; session: InviteSession }
  | { state: 'signed-out' }
  /** Passes by itself: the sign-in is not read yet, or its people are still loading. */
  | { state: 'starting' }
  /** Signed in, but the account cannot be used here right now. */
  | { state: 'blocked'; error: InviteError }

export function useInviteAccess(): InviteAccess {
  const { snapshot } = usePeople()
  const session = useInviteSession()
  const signedOut = useSignedOutAccountReason() !== null
  const known = useAppStore((state) => state.knotportProfileAuthStatus !== null)
  if (signedOut) {
    return { state: 'signed-out' }
  }
  if (!session) {
    // A build or device that offers no sign-in stays like this.
    return known ? { state: 'blocked', error: { kind: 'off' } } : { state: 'starting' }
  }
  // Until the people of this very account are here, the service may still answer for the one before.
  if (snapshot.kind === 'ready' && snapshot.accountId === session.accountId) {
    return { state: 'ready', accountId: snapshot.accountId, session }
  }
  if (snapshot.kind === 'loading' && snapshot.devicePendingReview) {
    return { state: 'blocked', error: { kind: 'refused', reason: 'device-pending-review' } }
  }
  if (snapshot.kind === 'loading' && snapshot.connection === 'disconnected') {
    return { state: 'blocked', error: { kind: 'unreachable' } }
  }
  return { state: 'starting' }
}
