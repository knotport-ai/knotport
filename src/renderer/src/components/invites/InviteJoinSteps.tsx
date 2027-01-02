import { useEffect, useState, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { ReadInvite } from '../../../../shared/invites/invite-link'
import type { InviteError, InvitePreview } from '../../../../shared/invites/invite-view'
import { usePeople } from '../people/use-people'
import { EndedInvite, OwnInvite } from './EndedInvite'
import {
  ChatNotOpened,
  InviteHeading,
  ReadingInvite,
  SignInForInvite,
  UnreadInvite,
  WaitingForApproval
} from './InviteJoinScreens'
import { InvitePreviewCard } from './InvitePreviewCard'
import { inviteEndOf, inviteErrorSentence } from './invite-copy'
import { useInviteSession } from './invite-session'
import { useInviteAccess, type InviteAccess } from './use-invite-access'
import { useInviteJoin, type InviteUse } from './use-invite-join'

type InviteStepsProps = {
  invite: ReadInvite
  /** It waits on this computer, and comes back until it is used or forgotten. */
  saved: boolean
  /** Whether closing now leaves it saved. */
  keep: RefObject<boolean>
  /** Back to the field, for an invite that was typed there. */
  onAnother?: () => void
  onClose: () => void
}

/** One invite, from reading it to where it leads. Each account that signs in reads it anew. */
export function InviteJoinSteps(props: InviteStepsProps): React.JSX.Element {
  const { keep, onClose, saved } = props
  const access = useInviteAccess()
  const people = usePeople()
  const session = useInviteSession()
  const [use, setUse] = useState<InviteUse | null>(null)
  const over = use !== null && use.session !== session
  useEffect(() => {
    if (access.state !== 'ready') {
      keep.current = true
    }
  }, [access.state, keep])
  useEffect(() => {
    // The account that used the invite is gone, and the next one has nothing to do with it. When it is not
    // known whether that worked, a saved link stays saved and is offered again only if it did not.
    if (over) {
      keep.current = !use.accepted
      onClose()
    }
  }, [keep, onClose, over, use])

  if (over || access.state === 'starting') {
    return <ReadingInvite />
  }
  switch (access.state) {
    case 'signed-out':
      return <SignInForInvite saved={saved} />
    case 'blocked':
      return (
        <UnreadInvite
          error={access.error}
          onRetry={() => void people.actions.refresh()}
          onForget={forgetAction(props)}
        />
      )
    case 'ready':
      return (
        <AccountInviteSteps
          key={access.session.generation}
          {...props}
          access={access}
          onUse={setUse}
        />
      )
  }
}

function forgetAction({ keep, onClose, saved }: InviteStepsProps): (() => void) | undefined {
  return saved
    ? () => {
        keep.current = false
        onClose()
      }
    : undefined
}

function AccountInviteSteps({
  access,
  onUse,
  ...props
}: InviteStepsProps & {
  access: Extract<InviteAccess, { state: 'ready' }>
  onUse: (use: InviteUse | null) => void
}): React.JSX.Element {
  const { invite, keep, onAnother, onClose } = props
  const { state, retry, redeem, retryOpen } = useInviteJoin({
    invite: invite.invite,
    accountId: access.accountId,
    session: access.session,
    onUse,
    onOpened: onClose
  })
  const unread = state.step === 'loading' || state.step === 'unread'
  useEffect(() => {
    keep.current = unread
  }, [keep, unread])

  switch (state.step) {
    case 'loading':
      return <ReadingInvite />
    case 'unread':
      return <UnreadInvite error={state.error} onRetry={retry} onForget={forgetAction(props)} />
    case 'refused':
      return state.reason === 'own-invite' ? (
        <OwnInvite inviteKey={invite.key} status={null} onClose={onClose} />
      ) : (
        <EndedInvite
          inviteKey={invite.key}
          reason={state.reason}
          inviterName={state.preview.inviter?.name ?? null}
          onAnother={onAnother}
          onClose={onClose}
        />
      )
    case 'asked':
      return <WaitingForApproval />
    case 'opening':
      return state.failed ? (
        <ChatNotOpened onRetry={retryOpen} />
      ) : (
        <AcceptInvite preview={state.preview} busy="opening" error={null} onAccept={redeem} />
      )
    case 'shown':
      break
  }
  const { preview } = state
  // What the reader already is to the invite decides before its status: an ended link can still lead home.
  if (preview.relationship === 'pending_approval') {
    return <WaitingForApproval />
  }
  if (preview.relationship === 'own_invite') {
    return <OwnInvite inviteKey={invite.key} status={preview.status} onClose={onClose} />
  }
  const ended = isAlreadyIn(preview) ? null : inviteEndOf(preview)
  return ended ? (
    <EndedInvite
      inviteKey={invite.key}
      reason={ended}
      inviterName={null}
      onAnother={onAnother}
      onClose={onClose}
    />
  ) : (
    <AcceptInvite
      preview={preview}
      busy={state.redeeming ? 'accepting' : null}
      error={state.error}
      onAccept={redeem}
    />
  )
}

function isAlreadyIn({ relationship }: InvitePreview): boolean {
  return relationship === 'already_connected' || relationship === 'already_member'
}

function shownTitle(t: Translate, preview: InvitePreview): string {
  const { inviter, group, relationship } = preview
  if (relationship === 'already_connected') {
    return inviter
      ? t('invites.connected.title', 'You and {{name}} are already contacts', {
          name: inviter.name
        })
      : t('invites.connected.titleUnnamed', 'You’re already contacts')
  }
  if (relationship === 'already_member') {
    return group?.name
      ? t('invites.member.title', 'You’re already in {{group}}', { group: group.name })
      : t('invites.member.titleUnnamed', 'You’re already in this group')
  }
  if (preview.kind === 'group' && !group?.name) {
    return t('invites.group.titlePrivate', 'Join this private group?')
  }
  return preview.kind === 'group'
    ? t('invites.group.title', 'Join {{group}}?', { group: group?.name ?? '' })
    : t('invites.personal.title', 'Connect with {{name}}?', { name: inviter?.name ?? '' })
}

function AcceptInvite({
  preview,
  busy,
  error,
  onAccept
}: {
  preview: InvitePreview
  /** While only the chat is opening, the window can be closed. */
  busy: 'accepting' | 'opening' | null
  error: InviteError | null
  onAccept: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const already = isAlreadyIn(preview)
  const accept = already
    ? t('invites.openChat', 'Open chat')
    : preview.kind === 'personal'
      ? t('invites.accept', 'Accept')
      : preview.group?.requiresApproval
        ? t('invites.askToJoin', 'Request to join')
        : t('invites.joinGroup', 'Join group')
  return (
    <>
      <InviteHeading
        title={shownTitle(t, preview)}
        detail={
          !already && preview.kind === 'personal'
            ? t('invites.personal.detail', 'You become each other’s contacts right away.')
            : undefined
        }
      />
      <InvitePreviewCard preview={preview} brief={already} />
      {error ? <DialogError>{inviteErrorSentence(t, error)}</DialogError> : null}
      <DialogFooter>
        <DialogCancel disabled={busy === 'accepting'}>
          {already || busy === 'opening'
            ? t('auto.components.ui.dialog.f26c4baeda', 'Close')
            : t('invites.notNow', 'Not now')}
        </DialogCancel>
        <Button type="button" size="sm" busy={busy !== null} busyLabel={accept} onClick={onAccept}>
          {accept}
        </Button>
      </DialogFooter>
    </>
  )
}
