import { useEffect, useRef, useState } from 'react'
import { CalendarClock, History, Loader2, ShieldCheck, UserRound, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import type { SharedSpacesApi, SpaceInvite, SpaceSummary } from './shared-spaces-model'
import { effectiveInviteState } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { expiryLabel, inviteStatusLabel, roleAccessLabel, roleLabel } from './shared-spaces-labels'

type ReviewState =
  | { status: 'loading'; invite: SpaceInvite | null }
  | { status: 'ready'; invite: SpaceInvite }
  | { status: 'joining'; invite: SpaceInvite }
  | { status: 'error'; invite: SpaceInvite | null; message: string }

/** Recipient-side review: who invited you, to what, with which access, history and expiry. */
export function SpaceInviteReviewDialog({
  reference,
  initialInvite,
  viewerName,
  api,
  onClose,
  onJoined
}: {
  reference: { inviteId: string } | { token: string }
  initialInvite: SpaceInvite | null
  viewerName: string | null
  api: SharedSpacesApi
  onClose: () => void
  onJoined: (space: SpaceSummary, invite: SpaceInvite) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<ReviewState>({ status: 'loading', invite: initialInvite })
  const refKey = 'token' in reference ? `token:${reference.token}` : `invite:${reference.inviteId}`

  useEffect(() => {
    let live = true
    // The preview rechecks the offer server-side; the inbox row alone is never enough to accept.
    void api.previewInvite(reference).then(
      (invite) => live && setState({ status: 'ready', invite }),
      (error: unknown) =>
        live &&
        setState({
          status: 'error',
          invite: initialInvite,
          message: collaborationErrorMessage(error, t, 'invite')
        })
    )
    return () => {
      live = false
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- one preview per reference
  }, [api, refKey])

  const invite = state.invite
  const inviteState = invite ? effectiveInviteState(invite) : null
  const acceptable = state.status === 'ready' && inviteState === 'pending'
  const acceptRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // The button is disabled while the preview loads; focus it once it can be pressed.
    if (acceptable) {
      acceptRef.current?.focus()
    }
  }, [acceptable])

  const accept = async (): Promise<void> => {
    if (state.status !== 'ready') {
      return
    }
    const current = state.invite
    setState({ status: 'joining', invite: current })
    try {
      const space = await api.acceptInvite(current.inviteId, current.version)
      onJoined(space, current)
    } catch (error) {
      setState({
        status: 'error',
        invite: current,
        message: collaborationErrorMessage(error, t, 'invite')
      })
    }
  }

  const inviter = invite?.inviter.displayName?.trim() || t('sharedSpaces.someone', 'Someone')
  const facts = invite
    ? [
        {
          icon: <UserRound aria-hidden />,
          label: t('sharedSpaces.review.from', 'From'),
          value: inviter
        },
        {
          icon: <Users aria-hidden />,
          label: t('sharedSpaces.review.for', 'For'),
          value: viewerName
            ? t('sharedSpaces.review.forYou', '{{name}} (this account)', { name: viewerName })
            : t('sharedSpaces.review.thisAccount', 'This account only')
        },
        {
          icon: <ShieldCheck aria-hidden />,
          label: t('sharedSpaces.review.access', 'Access'),
          value: `${roleLabel(invite.role, t)} · ${roleAccessLabel(invite.role, t)}`
        },
        {
          icon: <History aria-hidden />,
          label: t('sharedSpaces.review.history', 'History'),
          value: invite.sharesHistory
            ? t(
                'sharedSpaces.review.historyShared',
                'You will see messages and files from before you joined'
              )
            : t('sharedSpaces.review.historyNew', 'You will see only what is shared after you join')
        },
        {
          icon: <CalendarClock aria-hidden />,
          label: t('sharedSpaces.review.expiry', 'Invitation'),
          value: expiryLabel(invite.expiresAt, t)
        }
      ]
    : []

  return (
    <Dialog open onOpenChange={(open) => !open && state.status !== 'joining' && onClose()}>
      <DialogContent size="form" surface="security">
        <DialogHeader>
          <DialogTitle>
            {invite
              ? t('sharedSpaces.review.title', 'Join {{space}}?', { space: invite.title })
              : t('sharedSpaces.review.loadingTitle', 'Review invitation')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.review.description',
              'Check who invited you and what you can do before you join. Your chats, files and bots stay private.'
            )}
          </DialogDescription>
        </DialogHeader>

        {state.status === 'loading' && !invite ? (
          <p className="flex items-center gap-2 text-settings-detail text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('sharedSpaces.review.checking', 'Checking the invitation…')}
          </p>
        ) : null}

        {facts.length > 0 ? (
          <dl className="flex flex-col gap-2.5 rounded-lg bg-settings-surface-subtle px-3.5 py-3">
            {facts.map((fact) => (
              <div key={fact.label} className="flex items-start gap-2.5">
                <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{fact.icon}</span>
                <dt className="w-20 shrink-0 text-settings-detail text-muted-foreground">
                  {fact.label}
                </dt>
                <dd className="min-w-0 text-settings-body text-foreground">{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {inviteState && inviteState !== 'pending' && state.status !== 'error' ? (
          <DialogError>{inviteStatusLabel(inviteState, t)}</DialogError>
        ) : null}
        {state.status === 'error' ? <DialogError>{state.message}</DialogError> : null}

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={state.status === 'joining'}
            onClick={onClose}
          >
            {t('sharedSpaces.review.notNow', 'Not now')}
          </Button>
          <Button
            ref={acceptRef}
            type="button"
            size="sm"
            disabled={!acceptable}
            onClick={() => void accept()}
          >
            {state.status === 'joining' ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : null}
            {t('sharedSpaces.review.accept', 'Accept and join')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
