// The one place invite windows are mounted, so a link the system hands over opens wherever the person is.
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { inviteKeyOf } from '../../../../shared/invites/invite-link'
import { getChatClientStore } from '../people/chat-client-store'
import {
  closeInviteDialog,
  getInviteDialogRequest,
  openGroupInvites,
  openSavedInvite,
  useInviteDialogRequest
} from './invite-dialog-store'
import { InviteAccessGate } from './InviteAccessGate'
import { inThisInviteSession, useInviteSession } from './invite-session'
import { useInviteAccess } from './use-invite-access'
import { invitesOffered } from './invites-offered'

const JoinInviteDialog = lazy(() =>
  import('./JoinInviteDialog').then((module) => ({ default: module.JoinInviteDialog }))
)
const PersonalInviteDialog = lazy(() =>
  import('./PersonalInviteDialog').then((module) => ({ default: module.PersonalInviteDialog }))
)
const GroupInviteDialog = lazy(() =>
  import('./GroupInviteDialog').then((module) => ({ default: module.GroupInviteDialog }))
)

/** `held` while first-run setup covers the window: a saved link waits for it to finish. */
export function InviteDialogHost({ held }: { held: boolean }): React.JSX.Element | null {
  const request = useInviteDialogRequest()
  useSavedInvite(held)
  useJoinRequestToasts()
  if (!request || held || !invitesOffered()) {
    return null
  }
  const { view, key } = request
  return (
    <Suspense fallback={null}>
      <ModalBoundary boundaryId="modal.invites" resetKey={key}>
        {view.kind === 'join' ? (
          <JoinInviteDialog
            key={key}
            invite={view.invite}
            saved={view.saved}
            onClose={closeInviteDialog}
          />
        ) : (
          <InviteAccessGate key={key} onClose={closeInviteDialog}>
            {(generation) =>
              view.kind === 'personal' ? (
                <PersonalInviteDialog key={generation} onClose={closeInviteDialog} />
              ) : (
                <GroupInviteDialog
                  key={generation}
                  conversationId={view.conversationId}
                  onClose={closeInviteDialog}
                />
              )
            }
          </InviteAccessGate>
        )}
      </ModalBoundary>
    </Suspense>
  )
}

function isSameInvite(open: string | null, pending: string): boolean {
  return open !== null && inviteKeyOf(open) === inviteKeyOf(pending)
}

/** Opens a link that waits on disk: when it arrives, at start, and again after signing in. */
function useSavedInvite(held: boolean): void {
  const offered = invitesOffered()
  const { state: access } = useInviteAccess()
  const session = useInviteSession()
  const [arrivals, setArrivals] = useState(0)
  useEffect(() => window.api?.invites?.onPending?.(() => setArrivals((count) => count + 1)), [])
  // Asking marks the link as shown, so ask only once its window could really open.
  const askable = offered && !held && (access === 'ready' || access === 'signed-out')
  useEffect(() => {
    if (!askable) {
      return
    }
    let stale = false
    void window.api?.invites
      ?.peekPending()
      .then((pending) => {
        // A signed-out window asks once for each link, not at every start. Only one answer says a link is
        // fresh, so that one counts even when another question followed it.
        if (!pending || (!pending.fresh && (stale || access === 'signed-out'))) {
          return
        }
        const open = getInviteDialogRequest()?.view
        // Its window is open already and turns into the preview by itself after signing in.
        if (open?.kind !== 'join' || !isSameInvite(open.invite, pending.invite)) {
          openSavedInvite(pending.invite)
        }
      })
      .catch(() => {})
    return () => {
      stale = true
    }
    // Another account gets its own chance to see it.
  }, [access, arrivals, askable, session])
}

/** Tells an owner or admin that someone waits. One notice for each group, however many people ask. */
function useJoinRequestToasts(): void {
  useEffect(() => {
    const store = getChatClientStore()
    return store.api?.onJoinRequestsChanged?.(({ conversationId, arrived }) => {
      const open = getInviteDialogRequest()?.view
      if (!arrived || (open?.kind === 'group' && open.conversationId === conversationId)) {
        return
      }
      const snapshot = store.getSnapshot()
      const group =
        snapshot.status === 'ready'
          ? snapshot.groups?.find((entry) => entry.id === conversationId)
          : undefined
      toast(
        group
          ? translate('invites.requests.arrived', 'Someone asked to join {{group}}', {
              group: group.title
            })
          : translate('invites.requests.arrivedUnnamed', 'Someone asked to join your group'),
        {
          id: `join-request-${conversationId}`,
          action: {
            label: translate('invites.requests.review', 'Review'),
            onClick: inThisInviteSession(() => openGroupInvites(conversationId))
          }
        }
      )
    })
  }, [])
}
