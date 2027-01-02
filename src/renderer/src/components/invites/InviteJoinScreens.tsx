// The plain screens of one invite: signing in, reading it, and what happened when it cannot go on.
import { AccountSignInAction } from '@/components/knotport-profiles/signed-out/AccountSignInAction'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'
import type { InviteError } from '../../../../shared/invites/invite-view'
import { SoftPanel } from './InviteDialogParts'
import { inviteErrorSentence } from './invite-copy'

export function InviteHeading({
  title,
  detail
}: {
  title: string
  detail?: string
}): React.JSX.Element {
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      {detail ? <DialogDescription>{detail}</DialogDescription> : null}
    </DialogHeader>
  )
}

/** `saved`: a link the system handed over waits on disk. Any other only waits in this window. */
export function SignInForInvite({ saved }: { saved: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <InviteHeading
        title={t('invites.signIn.title', 'Sign in to open this invite')}
        detail={
          saved
            ? t(
                'invites.signIn.detail',
                'It’s saved on this computer and opens once you’re signed in.'
              )
            : t('invites.signIn.detailTyped', 'Then you’ll see who it’s from before you accept.')
        }
      />
      <DialogFooter>
        <DialogCancel>{t('invites.notNow', 'Not now')}</DialogCancel>
        <AccountSignInAction size="sm">
          {t('appRail.signInOrCreateAccount', 'Sign in or create account')}
        </AccountSignInAction>
      </DialogFooter>
    </>
  )
}

export function ReadingInvite(): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <InviteHeading title={t('invites.reading', 'Opening invite…')} />
      <SoftPanel aria-busy="true" className="flex items-center gap-3">
        <Skeleton shape="card" className="size-11 shrink-0" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3.5 w-1/2" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </SoftPanel>
      <DialogFooter>
        <DialogCancel />
      </DialogFooter>
    </>
  )
}

/** Nothing is known about the invite yet. A saved one comes back at the next start until it is forgotten. */
export function UnreadInvite({
  error,
  onRetry,
  onForget
}: {
  error: InviteError
  onRetry: () => void
  onForget?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <InviteHeading
        title={t('invites.unread.title', 'Couldn’t open this invite')}
        detail={t('invites.unread.detail', 'Nothing was accepted. You can try again.')}
      />
      <DialogError onRetry={onRetry}>{inviteErrorSentence(t, error)}</DialogError>
      <DialogFooter
        start={
          onForget ? (
            <Button type="button" variant="ghost" size="sm" onClick={onForget}>
              {t('invites.forget', 'Forget this invite')}
            </Button>
          ) : null
        }
      >
        <DialogCancel>
          {onForget
            ? t('invites.notNow', 'Not now')
            : t('auto.components.ui.dialog.f26c4baeda', 'Close')}
        </DialogCancel>
      </DialogFooter>
    </>
  )
}

export function WaitingForApproval(): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <InviteHeading
        title={t('invites.waiting.title', 'Waiting to be let in')}
        detail={t(
          'invites.waiting.detail',
          'An owner or admin has to approve you. The group then appears in Groups.'
        )}
      />
      <DialogFooter>
        <DialogCancel>{t('invites.done', 'Done')}</DialogCancel>
      </DialogFooter>
    </>
  )
}

/** The invite is accepted; only its chat did not load. */
export function ChatNotOpened({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <InviteHeading
        title={t('invites.notOpened.title', 'Couldn’t open the chat')}
        detail={t(
          'invites.notOpened.detail',
          'You accepted the invite. Only its chat didn’t load.'
        )}
      />
      <DialogFooter>
        <DialogCancel>{t('auto.components.ui.dialog.f26c4baeda', 'Close')}</DialogCancel>
        <Button type="button" size="sm" onClick={onRetry}>
          {t('invites.notOpened.retry', 'Retry open')}
        </Button>
      </DialogFooter>
    </>
  )
}
