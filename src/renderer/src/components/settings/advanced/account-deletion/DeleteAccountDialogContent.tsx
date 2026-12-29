import type React from 'react'
import { useId } from 'react'
import { ExternalLink, Loader2, Mail, Users } from 'lucide-react'
import { Trans } from 'react-i18next'
import type { AccountDeletionTeamBlocker } from '../../../../../../shared/knotport-profiles/account-deletion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { SkeletonLine } from '@/components/ui/skeleton'
import { SwapLabel } from '@/components/ui/swap-label'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import {
  ACCOUNT_DELETION_SUPPORT_MAILTO,
  AccountDeletionSubmitFailureNotice,
  type AccountDeletionSubmitFailure
} from './DeleteAccountErrorNotices'

/**
 * Typing the email confirms. While the account is still being checked the same form is laid out with its
 * field off, so the answer only turns it on.
 */
export function AccountDeletionConfirmForm({
  id,
  email,
  checking,
  answers,
  typedEmail,
  locked,
  failure,
  onTypedEmailChange,
  onSubmit
}: {
  id: string
  email: string
  checking: boolean
  /** How many checks have finished. */
  answers: number
  typedEmail: string
  locked: boolean
  failure: AccountDeletionSubmitFailure | null
  onTypedEmailChange: (value: string) => void
  onSubmit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const emailInputId = useId()
  return (
    <form
      id={id}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <p className="text-xs text-muted-foreground">
        <SwapLabel
          active={checking ? 'checking' : 'stays'}
          options={{
            checking: (
              <span className="flex items-center gap-2">
                <Loader2
                  aria-hidden="true"
                  className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                />
                {t('settings.deleteAccount.checking', 'Checking your account…')}
              </span>
            ),
            stays: t(
              'settings.deleteAccount.localDataStays',
              'Projects and files on this computer stay.'
            )
          }}
        />
      </p>
      <div className="space-y-2 pt-3.5">
        <label
          htmlFor={emailInputId}
          className="block text-[13px] leading-[18px] text-muted-foreground"
        >
          {email ? (
            <Trans
              i18n={i18n}
              i18nKey="settings.deleteAccount.confirmEmailLabel"
              defaults="Type <email>{{email}}</email> to confirm"
              values={{ email }}
              components={{ email: <span className="font-medium text-foreground" /> }}
            />
          ) : (
            <SkeletonLine width={220} />
          )}
        </label>
        <Input
          // Each answer brings a fresh field, which takes the focus from the button that asked.
          key={answers}
          id={emailInputId}
          autoComplete="off"
          spellCheck={false}
          autoFocus={answers > 0}
          placeholder={email}
          value={typedEmail}
          disabled={checking || locked}
          onChange={(event) => onTypedEmailChange(event.target.value)}
        />
      </div>
      <NoticeSlot open={failure !== null}>
        <div className="pt-3.5">
          {failure ? <AccountDeletionSubmitFailureNotice failure={failure} /> : null}
        </div>
      </NoticeSlot>
    </form>
  )
}

export function AccountDeletionBlockersBox({
  teams,
  openingTeam,
  onOpenTeam
}: {
  teams: readonly AccountDeletionTeamBlocker[]
  openingTeam: boolean
  onOpenTeam: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (teams.length === 0) {
    return (
      <div className="rounded-xl bg-settings-surface-subtle">
        <div className="flex items-center gap-3 px-3.5 py-3">
          <Mail aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 text-xs leading-[18px] text-muted-foreground">
            {t(
              'settings.deleteAccount.blocker.manualSupportDetail',
              'We’ll help you delete it by email.'
            )}
          </p>
          <Button asChild variant="outline" size="xs" className="shrink-0">
            <a href={ACCOUNT_DELETION_SUPPORT_MAILTO}>
              {t('settings.deleteAccount.blocker.emailSupport', 'Email help@knotport.invalid')}
            </a>
          </Button>
        </div>
      </div>
    )
  }

  const seenKeys = new Map<string, number>()
  const teamRows = teams.map((team) => {
    const baseKey = `${team.role}:${team.name ?? ''}`
    const occurrence = seenKeys.get(baseKey) ?? 0
    seenKeys.set(baseKey, occurrence + 1)
    return { team, key: `${baseKey}:${occurrence}` }
  })

  return (
    <div className="divide-y divide-settings-divider rounded-xl bg-settings-surface-subtle">
      {teamRows.map(({ team, key }) => {
        const isOwner = team.role === 'owner'
        return (
          <div key={key} className="flex items-start gap-3 px-3.5 py-3">
            <Users aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium leading-5">
                {isOwner
                  ? team.name
                    ? t('settings.deleteAccount.blocker.ownerTitle', 'You own {{name}}', {
                        name: team.name
                      })
                    : t('settings.deleteAccount.blocker.ownerTitleGeneric', 'You own a team')
                  : team.name
                    ? t('settings.deleteAccount.blocker.memberTitle', 'You’re in {{name}}', {
                        name: team.name
                      })
                    : t('settings.deleteAccount.blocker.memberTitleGeneric', 'You’re in a team')}
              </p>
              <p className="mt-0.5 text-xs leading-[18px] text-muted-foreground">
                {isOwner
                  ? t(
                      'settings.deleteAccount.blocker.ownerDetail',
                      'Make someone else the owner and ask them to remove you, or delete the team.'
                    )
                  : team.name
                    ? t(
                        'settings.deleteAccount.blocker.memberDetail',
                        'Ask an admin at {{name}} to remove you from the team, then delete your account.',
                        { name: team.name }
                      )
                    : t(
                        'settings.deleteAccount.blocker.memberDetailGeneric',
                        'Ask a team admin to remove you from the team, then delete your account.'
                      )}
              </p>
            </div>
            {isOwner ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="self-center shrink-0"
                disabled={openingTeam}
                onClick={onOpenTeam}
              >
                {t('settings.deleteAccount.blocker.openTeam', 'Open team')}
                <ExternalLink aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
