import { AccountSignInAction } from '@/components/knotport-profiles/signed-out/AccountSignInAction'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { usePeople } from '../people/use-people'
import { InviteRowsLoading } from './InviteDialogParts'
import { InviteHeading } from './InviteJoinScreens'
import { inviteErrorSentence } from './invite-copy'
import { useInviteAccess } from './use-invite-access'

/** Shows an account's own links only once it is certain whose they are, and starts over for another. */
export function InviteAccessGate({
  onClose,
  children
}: {
  onClose: () => void
  children: (generation: number) => React.ReactNode
}): React.ReactNode {
  const t = useTranslate()
  const access = useInviteAccess()
  const people = usePeople()
  if (access.state === 'ready') {
    return children(access.session.generation)
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="confirm" surface="raised" steadyTop data-invite-dialog="waiting">
        <InviteHeading
          title={t('invites.manage', 'Manage links')}
          detail={
            access.state === 'signed-out'
              ? t('invites.error.signedOut', 'Sign in to use invites.')
              : undefined
          }
        />
        {access.state === 'starting' ? <InviteRowsLoading /> : null}
        {access.state === 'blocked' ? (
          <DialogError onRetry={() => void people.actions.refresh()}>
            {inviteErrorSentence(t, access.error)}
          </DialogError>
        ) : null}
        <DialogFooter>
          <DialogCancel>{t('auto.components.ui.dialog.f26c4baeda', 'Close')}</DialogCancel>
          {access.state === 'signed-out' ? (
            <AccountSignInAction size="sm">
              {t('appRail.signInOrCreateAccount', 'Sign in or create account')}
            </AccountSignInAction>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
