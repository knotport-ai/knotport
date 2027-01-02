// One invite from the moment it is opened: read what it is first, and accept it only on a press.
import { useContext, useEffect, useRef, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { AccountId } from '../../../../shared/conversations/people'
import type {
  AcceptedInvite,
  InviteError,
  InvitePreview,
  InviteRefusal
} from '../../../../shared/invites/invite-view'
import { appPeopleSource, PeopleSourceContext } from '../people/people-source'
import { settledInviteCall } from './invite-call'
import { currentInviteSession, type InviteSession } from './invite-session'
import { openAcceptedInvite } from './open-accepted-invite'

export type InviteJoinState =
  | { step: 'loading' }
  /** Nothing was learned about the invite, so it stays saved. */
  | { step: 'unread'; error: InviteError }
  | { step: 'shown'; preview: InvitePreview; redeeming: boolean; error: InviteError | null }
  /** Accepting said the invite leads nowhere, after the preview still looked fine. */
  | { step: 'refused'; preview: InvitePreview; reason: InviteRefusal }
  /** An admin has to let this person in first. */
  | { step: 'asked' }
  /** Accepted; only its chat is still on the way, or did not come. */
  | { step: 'opening'; preview: InvitePreview; accepted: AcceptedInvite; failed: boolean }

export type InviteUse = { session: InviteSession; accepted: boolean }

export type InviteJoin = {
  state: InviteJoinState
  retry: () => void
  redeem: () => void
  /** Looks for the chat again. The invite is accepted already and never sent a second time. */
  retryOpen: () => void
}

/** Refusals worth another press: the invite itself is still good. */
const RETRYABLE: ReadonlySet<InviteRefusal> = new Set([
  'other',
  'device-pending-review',
  'unsupported',
  'too-many-active'
])

/** Belongs to one account's session: mount it anew for another. */
export function useInviteJoin({
  invite,
  accountId,
  session,
  onUse,
  onOpened
}: {
  invite: string
  accountId: AccountId
  session: InviteSession
  /** From the press on, so the window never goes on to another account with an invite this one may have
   *  used. Null once that failed. */
  onUse: (use: InviteUse | null) => void
  onOpened: () => void
}): InviteJoin {
  const [state, setState] = useState<InviteJoinState>({ step: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const mounted = useMountedRef()
  const people = useContext(PeopleSourceContext) ?? appPeopleSource()
  const busy = useRef(false)
  const current = (): boolean => mounted.current && currentInviteSession() === session

  useEffect(() => {
    let stale = false
    void settledInviteCall(window.api?.invites?.resolve({ invite, accountId })).then((result) => {
      if (!stale) {
        setState(
          result.ok
            ? { step: 'shown', preview: result.value, redeeming: false, error: null }
            : { step: 'unread', error: result.error }
        )
      }
    })
    return () => {
      stale = true
    }
  }, [accountId, attempt, invite])

  const openChat = async (
    preview: InvitePreview,
    accepted: AcceptedInvite,
    verify: () => Promise<boolean>
  ): Promise<void> => {
    setState({ step: 'opening', preview, accepted, failed: false })
    // The lists here can still show a chat this account has lost, so only the service's word opens it.
    const opened =
      (await verify()) &&
      (await openAcceptedInvite({ people, accountId, accepted, wanted: current }))
    if (!current()) {
      return
    }
    if (opened) {
      onOpened()
    } else {
      setState({ step: 'opening', preview, accepted, failed: true })
    }
  }

  const redeem = async (preview: InvitePreview): Promise<void> => {
    setState({ step: 'shown', preview, redeeming: true, error: null })
    onUse({ session, accepted: false })
    const result = await settledInviteCall(window.api?.invites?.redeem({ invite, accountId }))
    if (!current()) {
      return
    }
    onUse(result.ok ? { session, accepted: true } : null)
    if (!result.ok) {
      const { error } = result
      setState(
        error.kind === 'refused' && !RETRYABLE.has(error.reason)
          ? { step: 'refused', preview, reason: error.reason }
          : { step: 'shown', preview, redeeming: false, error }
      )
      return
    }
    const { redemption, chatVerified } = result.value
    if (redemption.outcome === 'pending_approval') {
      setState({ step: 'asked' })
    } else {
      await openChat(preview, redemption, async () => chatVerified)
    }
  }

  const once = (run: () => Promise<void>): void => {
    // The preview was read for this account; another one must read it again first.
    if (busy.current || !current()) {
      return
    }
    busy.current = true
    void run().finally(() => {
      busy.current = false
    })
  }

  return {
    state,
    retry: () => {
      setState({ step: 'loading' })
      setAttempt((count) => count + 1)
    },
    redeem: () => {
      if (state.step === 'shown') {
        once(() => redeem(state.preview))
      }
    },
    retryOpen: () => {
      if (state.step === 'opening' && state.failed) {
        const { preview, accepted } = state
        once(() =>
          openChat(
            preview,
            accepted,
            async () =>
              (await settledInviteCall(window.api?.invites?.prepareChat({ accountId, accepted })))
                .ok
          )
        )
      }
    }
  }
}
