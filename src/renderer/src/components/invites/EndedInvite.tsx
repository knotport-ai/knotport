// An invite that cannot be accepted: why, and the one thing that still helps.
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { inviteWebUrl, isInviteToken } from '../../../../shared/invites/invite-link'
import type { InviteRefusal, InviteStatus } from '../../../../shared/invites/invite-view'
import { openPeopleRequests } from '../people/people-requests-opening'
import { InviteCopyButton } from './InviteDialogParts'
import { InviteHeading } from './InviteJoinScreens'
import { inviteRefusalNotice, ownInviteNotice } from './invite-copy'
import { openPersonalInvites } from './invite-dialog-store'

export function EndedInvite({
  inviteKey,
  reason,
  inviterName,
  onAnother,
  onClose
}: {
  inviteKey: string
  reason: Exclude<InviteRefusal, 'own-invite'>
  inviterName: string | null
  /** Back to the field, for an invite that was typed there. */
  onAnother?: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const notice = inviteRefusalNotice(t, reason, !isInviteToken(inviteKey))
  return (
    <>
      <InviteHeading
        title={notice?.title ?? t('invites.error.other', 'That didn’t work. Try again.')}
        detail={notice?.detail}
      />
      <DialogFooter
        start={
          onAnother ? (
            <Button type="button" variant="ghost" size="sm" onClick={onAnother}>
              {t('invites.enterAnother', 'Enter another')}
            </Button>
          ) : null
        }
      >
        <DialogCancel>{t('auto.components.ui.dialog.f26c4baeda', 'Close')}</DialogCancel>
        {reason === 'nearby-confirmation' ? (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              onClose()
              openPeopleRequests(inviterName)
            }}
          >
            {t('invites.nearby.open', 'Open People')}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  )
}

/** The account's own link. `status` is null when the service said only whose it is. */
export function OwnInvite({
  inviteKey,
  status,
  onClose
}: {
  inviteKey: string
  status: InviteStatus | null
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { title, detail } = ownInviteNotice(t, status)
  return (
    <>
      <InviteHeading title={title} detail={detail} />
      <DialogFooter>
        <DialogCancel>{t('auto.components.ui.dialog.f26c4baeda', 'Close')}</DialogCancel>
        {status === 'valid' && isInviteToken(inviteKey) ? (
          <InviteCopyButton text={inviteWebUrl(inviteKey)} />
        ) : null}
        <Button
          type="button"
          size="sm"
          onClick={() => {
            onClose()
            openPersonalInvites()
          }}
        >
          {t('invites.manage', 'Manage links')}
        </Button>
      </DialogFooter>
    </>
  )
}
