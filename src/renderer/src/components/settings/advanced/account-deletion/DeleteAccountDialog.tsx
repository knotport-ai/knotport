import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Trans } from 'react-i18next'
import { toast } from 'sonner'
import type { AccountDeletionPreview } from '../../../../../../shared/knotport-profiles/account-deletion'
import { openCloudConsoleHome } from '@/components/settings/accounts/knotport/KnotportConsoleRow'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { SwapLabel, SwapSlot } from '@/components/ui/swap-label'
import { useMountedRef } from '@/hooks/useMountedRef'
import { i18n } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { currentAccountId, signedInAccountId, signOutAccount } from './account-deletion-sign-out'
import {
  AccountDeletionBlockersBox,
  AccountDeletionConfirmForm
} from './DeleteAccountDialogContent'
import {
  AccountDeletionPreviewErrorNotice,
  type AccountDeletionPreviewErrorReason,
  type AccountDeletionSubmitFailure
} from './DeleteAccountErrorNotices'

const CONFIRM_FORM_ID = 'knotport-delete-account-form'

/** The last answer; a later check leaves it on screen until the next one arrives. */
type PreviewPhase =
  | { kind: 'loading' }
  | { kind: 'blocked'; preview: AccountDeletionPreview }
  | { kind: 'ready'; preview: AccountDeletionPreview }
  | { kind: 'preview-error'; reason: AccountDeletionPreviewErrorReason }

function emailsMatch(typed: string, accountEmail: string): boolean {
  const normalizedTyped = typed.trim().toLowerCase()
  const normalizedAccount = accountEmail.trim().toLowerCase()
  return normalizedAccount.length > 0 && normalizedTyped === normalizedAccount
}

function previewAnnouncementText(phase: PreviewPhase, checking: boolean, t: Translate): string {
  if (checking) {
    return t('settings.deleteAccount.checking', 'Checking your account…')
  }
  if (phase.kind === 'blocked') {
    return phase.preview.teams.length > 0
      ? t(
          'settings.deleteAccount.teamBlockedDescription',
          'Self-serve deletion is for accounts that aren’t in a team.'
        )
      : t(
          'settings.deleteAccount.catchAllBlockedDescription',
          'We can’t delete this account automatically.'
        )
  }
  if (phase.kind === 'ready') {
    return t(
      'settings.deleteAccount.readyAnnouncement',
      'Account check finished. Type your email to confirm.'
    )
  }
  return ''
}

async function readPreviewPhase(): Promise<PreviewPhase> {
  try {
    const result = await window.api.knotportProfiles.accountDeletionPreview()
    if (result.status === 'ok') {
      return { kind: result.preview.blocked ? 'blocked' : 'ready', preview: result.preview }
    }
    return {
      kind: 'preview-error',
      reason:
        result.status === 'rate-limited' || result.status === 'reconnect-required'
          ? result.status
          : 'failed'
    }
  } catch {
    return { kind: 'preview-error', reason: 'failed' }
  }
}

/** One account's session: its check, its typed email and its sign-out never pass to another account. */
function DeleteAccountDialogSession({
  account,
  onClose
}: {
  account: string
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const authStatus = useAppStore((state) => state.knotportProfileAuthStatus)
  const fallbackEmail = authStatus?.cloud?.email ?? ''
  const consoleOrigin = authStatus?.capabilities?.consoleOrigin

  const [phase, setPhase] = useState<PreviewPhase>({ kind: 'loading' })
  const [rechecking, setRechecking] = useState(false)
  const checking = phase.kind === 'loading' || rechecking
  const [answers, setAnswers] = useState(0)
  const [typedEmail, setTypedEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitFailure, setSubmitFailure] = useState<AccountDeletionSubmitFailure | null>(null)
  const [openingTeam, setOpeningTeam] = useState(false)
  const previewRequestIdRef = useRef(0)
  // After a post-freeze failure, keep the dialog open to read, then sign out on dismiss/unmount.
  const signOutOnDismissRef = useRef(false)

  const finishPendingSignOut = useCallback((): void => {
    if (!signOutOnDismissRef.current) {
      return
    }
    signOutOnDismissRef.current = false
    void signOutAccount(account)
  }, [account])

  useEffect(() => () => finishPendingSignOut(), [finishPendingSignOut])

  const loadPreview = useCallback(async (): Promise<void> => {
    const requestId = ++previewRequestIdRef.current
    setRechecking(true)
    // The answer puts the focus back in this field, so a repeated Enter must find nothing to confirm.
    setTypedEmail('')
    const answer = await readPreviewPhase()
    if (
      !mountedRef.current ||
      requestId !== previewRequestIdRef.current ||
      currentAccountId() !== account
    ) {
      return
    }
    setPhase(answer)
    setSubmitFailure(null)
    setAnswers((count) => count + 1)
    setRechecking(false)
  }, [account, mountedRef])

  useEffect(() => {
    void loadPreview()
    return () => {
      previewRequestIdRef.current += 1
    }
  }, [loadPreview])

  const requestClose = (): void => {
    if (submitting) {
      return
    }
    finishPendingSignOut()
    onClose()
  }

  const handleOpenTeam = (): void => {
    if (openingTeam) {
      return
    }
    setOpeningTeam(true)
    void openCloudConsoleHome(t, consoleOrigin).finally(() => {
      if (mountedRef.current) {
        setOpeningTeam(false)
      }
    })
  }

  const activePreview = phase.kind === 'ready' || phase.kind === 'blocked' ? phase.preview : null
  const displayEmail = activePreview?.email || fallbackEmail
  const isPostFreezeFailure = submitFailure === 'after-freeze'
  const isUnknownOutcome = submitFailure === 'unknown-outcome'
  const isAlreadyFrozen = submitFailure === 'already-frozen'
  const deleteLocked = isPostFreezeFailure || isUnknownOutcome || isAlreadyFrozen
  const canDelete =
    phase.kind === 'ready' &&
    !checking &&
    !submitting &&
    !deleteLocked &&
    emailsMatch(typedEmail, phase.preview.email)

  const handleConfirmDelete = async (): Promise<void> => {
    if (phase.kind !== 'ready' || checking || submitting || deleteLocked) {
      return
    }
    const confirmedEmail = phase.preview.email
    if (!emailsMatch(typedEmail, confirmedEmail) || currentAccountId() !== account) {
      return
    }
    setSubmitting(true)
    setSubmitFailure(null)
    try {
      const result = await window.api.knotportProfiles.accountDeletionStart({
        email: typedEmail.trim()
      })
      // Handle terminal outcomes even if the dialog unmounted mid-POST (e.g. session invalidation).
      if (result.status === 'deleting') {
        const outcome = await signOutAccount(account)
        if (mountedRef.current) {
          setSubmitting(false)
        }
        // Signing out took this session away, but the dialog is still asked to be open. Once another
        // account is signed in here, it is that account's dialog and stays.
        const shown = currentAccountId()
        if (shown === null || shown === account) {
          onClose()
        }
        if (outcome === 'someone-else') {
          return
        }
        toast.success(t('settings.deleteAccount.toast.title', 'Deleting your Knotport account'), {
          description:
            outcome === 'signed-out'
              ? t('settings.deleteAccount.toast.description', 'You’re signed out.')
              : t(
                  'settings.deleteAccount.toast.descriptionSignOutFailed',
                  'Sign out manually to clear this device.'
                )
        })
        return
      }
      if (result.status === 'started_with_problem') {
        if (mountedRef.current) {
          setSubmitting(false)
          setSubmitFailure('after-freeze')
          signOutOnDismissRef.current = true
        } else {
          void signOutAccount(account)
          toast.error(
            t(
              'settings.deleteAccount.error.afterFreezeTitle',
              'Deletion started, but hit a problem'
            ),
            {
              description: t(
                'settings.deleteAccount.error.afterFreezeToast',
                'We’ve been notified. Contact help@knotport.invalid if you need help.'
              )
            }
          )
        }
        return
      }
      if (!mountedRef.current) {
        return
      }
      setSubmitting(false)
      if (result.status === 'blocked') {
        void loadPreview()
        return
      }
      if (result.errorCode === 'unknown_outcome') {
        setSubmitFailure('unknown-outcome')
        return
      }
      if (result.errorCode === 'already_frozen') {
        setSubmitFailure('already-frozen')
        return
      }
      setSubmitFailure(result.errorCode === 'rate_limited' ? 'rate-limited' : 'before-freeze')
    } catch {
      if (mountedRef.current) {
        setSubmitting(false)
        setSubmitFailure('unknown-outcome')
      }
    }
  }

  const isBlocked = phase.kind === 'blocked'
  const offersCheckAgain = isBlocked || isUnknownOutcome
  const offersRecheck = offersCheckAgain || phase.kind === 'preview-error'
  const statusAnnouncement = previewAnnouncementText(phase, checking, t)

  return (
    <Dialog open onOpenChange={(nextOpen) => (!nextOpen ? requestClose() : undefined)}>
      <DialogContent size="form" surface="security" steadyTop busy={submitting}>
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {statusAnnouncement}
        </div>
        <DialogHeader>
          <DialogTitle>
            {t('settings.deleteAccount.dialogTitle', 'Delete your Knotport account?')}
          </DialogTitle>
          <DialogDescription>
            <SwapLabel
              active={!isBlocked ? 'warning' : phase.preview.teams.length > 0 ? 'team' : 'manual'}
              options={{
                warning: displayEmail ? (
                  <Trans
                    i18n={i18n}
                    i18nKey="settings.deleteAccount.dialogDescription"
                    defaults="This permanently deletes your Knotport account (<email>{{email}}</email>) and its cloud data. You can’t undo it."
                    values={{ email: displayEmail }}
                    components={{ email: <span className="font-medium text-foreground" /> }}
                  />
                ) : (
                  t(
                    'settings.deleteAccount.dialogDescriptionNoEmail',
                    'This permanently deletes your Knotport account and its cloud data. You can’t undo it.'
                  )
                ),
                team: t(
                  'settings.deleteAccount.teamBlockedDescription',
                  'Self-serve deletion is for accounts that aren’t in a team.'
                ),
                manual: t(
                  'settings.deleteAccount.catchAllBlockedDescription',
                  'We can’t delete this account automatically.'
                )
              }}
            />
          </DialogDescription>
        </DialogHeader>

        <div>
          <NoticeSlot open={isBlocked}>
            {isBlocked ? (
              <AccountDeletionBlockersBox
                teams={phase.preview.teams}
                openingTeam={openingTeam}
                onOpenTeam={handleOpenTeam}
              />
            ) : null}
          </NoticeSlot>
          <NoticeSlot open={phase.kind === 'preview-error'}>
            {phase.kind === 'preview-error' ? (
              <AccountDeletionPreviewErrorNotice reason={phase.reason} />
            ) : null}
          </NoticeSlot>
          <NoticeSlot open={phase.kind === 'loading' || phase.kind === 'ready'}>
            <AccountDeletionConfirmForm
              id={CONFIRM_FORM_ID}
              email={displayEmail}
              checking={checking}
              answers={answers}
              typedEmail={typedEmail}
              locked={submitting || deleteLocked}
              failure={submitFailure}
              onTypedEmailChange={setTypedEmail}
              onSubmit={() => void handleConfirmDelete()}
            />
          </NoticeSlot>
        </div>

        <DialogFooter
          // On the far side from Delete, so a second press on it never lands on deleting.
          start={
            <SwapSlot present={offersRecheck}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                busy={checking && offersRecheck}
                onClick={() => void loadPreview()}
              >
                <SwapLabel
                  align="center"
                  active={offersCheckAgain ? 'check' : 'retry'}
                  options={{
                    check: t('settings.deleteAccount.checkAgain', 'Check again'),
                    retry: t('settings.deleteAccount.tryAgain', 'Try again')
                  }}
                />
              </Button>
            </SwapSlot>
          }
        >
          <DialogCancel>
            <SwapLabel
              align="center"
              active={isPostFreezeFailure ? 'close' : 'cancel'}
              options={{
                close: t('settings.deleteAccount.close', 'Close'),
                cancel: t('settings.deleteAccount.cancel', 'Cancel')
              }}
            />
          </DialogCancel>
          <Button
            type="submit"
            form={CONFIRM_FORM_ID}
            variant="destructive"
            size="sm"
            busy={submitting}
            disabled={!canDelete}
          >
            {t('settings.deleteAccount.confirmButton', 'Delete account')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DeleteAccountDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element | null {
  const account = useAppStore((state) => signedInAccountId(state.knotportProfileAuthStatus))
  return open && account !== null ? (
    <DeleteAccountDialogSession
      key={account}
      account={account}
      onClose={() => onOpenChange(false)}
    />
  ) : null
}
