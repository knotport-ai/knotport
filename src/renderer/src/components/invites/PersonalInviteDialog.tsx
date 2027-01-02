// Invite people: make a link that connects whoever accepts it, copy it in the moment it is made, and turn
// off the ones that are still out there.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { EmptyStateFailedLine } from '@/components/ui/EmptyStateFailedLine'
import { Textarea } from '@/components/ui/textarea'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { publicProfileUrl } from '../../../../shared/invites/invite-link'
import {
  PERSONAL_INVITE_DEFAULT_DAYS,
  PERSONAL_INVITE_NOTE_MAX_LENGTH
} from '../../../../shared/invites/invite-view'
import { usePeople } from '../people/use-people'
import { InviteChoice, inviteExpiryChoices, inviteUseChoices, NO_USE_LIMIT } from './InviteChoice'
import {
  InviteCopyButton,
  InviteFreshLink,
  InviteRowsLoading,
  InviteSectionTitle,
  SoftPanel
} from './InviteDialogParts'
import { InviteLinkRow } from './InviteLinkRow'
import { inviteErrorSentence } from './invite-copy'
import { inviteExpiryText, inviteHintText, inviteUsesText } from './invite-link-facts'
import { usePersonalInvites, type PersonalInvites } from './use-personal-invites'

export function PersonalInviteDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const t = useTranslate()
  const invites = usePersonalInvites()
  const savedId = useAppStore((state) => state.knotportProfileAuthStatus?.cloud?.self?.knotportId)
  const { snapshot } = usePeople()
  const profile = publicProfileUrl(
    savedId || (snapshot.kind === 'ready' ? snapshot.myHandle : null)
  )
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="form"
        surface="raised"
        steadyTop
        showCloseButton
        data-invite-dialog="personal"
      >
        <DialogHeader>
          <DialogTitle>{t('invites.personal.manageTitle', 'Invite people')}</DialogTitle>
          <DialogDescription>
            {t(
              'invites.personal.manageDetail',
              'Whoever accepts your link becomes your contact right away.'
            )}
          </DialogDescription>
        </DialogHeader>
        {invites.fresh ? (
          <InviteFreshLink
            url={invites.fresh.url}
            copied={invites.fresh.copied}
            onAnother={invites.clearFresh}
          />
        ) : (
          <NewPersonalLink invites={invites} />
        )}
        {profile ? (
          <div className="flex items-center gap-2 px-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] leading-[18px]">
                {profile.replace(/^https:\/\//, '')}
              </p>
              <p className="text-xs leading-4 text-muted-foreground">
                {t('invites.profile.detail', 'Your public page. People there can send a request.')}
              </p>
            </div>
            <div className="-mr-2 shrink-0">
              <InviteCopyButton text={profile} variant="ghost-muted" />
            </div>
          </div>
        ) : null}
        <ActivePersonalLinks invites={invites} />
      </DialogContent>
    </Dialog>
  )
}

function NewPersonalLink({ invites }: { invites: PersonalInvites }): React.JSX.Element {
  const t = useTranslate()
  const [note, setNote] = useState('')
  const [days, setDays] = useState(String(PERSONAL_INVITE_DEFAULT_DAYS))
  const [uses, setUses] = useState(NO_USE_LIMIT)
  const { creating, createError } = invites
  return (
    <SoftPanel className="space-y-2.5">
      <Textarea
        variant="embedded-compact"
        rows={1}
        value={note}
        maxLength={PERSONAL_INVITE_NOTE_MAX_LENGTH}
        disabled={creating}
        placeholder={t('invites.personal.notePlaceholder', 'Add a note they’ll see (optional)')}
        aria-label={t('people.add.noteLabel', 'Note')}
        className="block min-h-4.5 [field-sizing:content]"
        onChange={(event) => setNote(event.target.value)}
      />
      <InviteChoice
        label={t('invites.expiresAfter', 'Expires after')}
        value={days}
        options={inviteExpiryChoices(t)}
        disabled={creating}
        onChange={setDays}
      />
      <InviteChoice
        label={t('invites.worksFor', 'Works for')}
        value={uses}
        options={inviteUseChoices(t)}
        disabled={creating}
        onChange={setUses}
      />
      {createError ? <DialogError>{inviteErrorSentence(t, createError)}</DialogError> : null}
      <div className="flex justify-end pt-0.5">
        <Button
          type="button"
          size="sm"
          busy={creating}
          busyLabel={t('invites.create', 'Create and copy link')}
          onClick={() =>
            invites.create({
              ...(note.trim() ? { note: note.trim() } : {}),
              expiresInDays: Number(days),
              ...(uses === NO_USE_LIMIT ? {} : { maxUses: Number(uses) })
            })
          }
        >
          {t('invites.create', 'Create and copy link')}
        </Button>
      </div>
    </SoftPanel>
  )
}

function ActivePersonalLinks({ invites }: { invites: PersonalInvites }): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { links, listError } = invites
  // With nothing out there, there is nothing to manage.
  if (links?.length === 0 && !listError) {
    return null
  }
  return (
    <section className="mt-1 min-w-0 px-3">
      <InviteSectionTitle>{t('invites.active', 'Active links')}</InviteSectionTitle>
      {listError ? (
        <div className="mt-1.5 text-xs text-muted-foreground">
          <EmptyStateFailedLine
            title={inviteErrorSentence(t, listError)}
            onRetry={invites.reload}
          />
        </div>
      ) : links === null ? (
        <div className="mt-2">
          <InviteRowsLoading />
        </div>
      ) : (
        <ul className="mt-0.5 max-h-60 overflow-y-auto scrollbar-sleek">
          {links.map((link) => (
            <InviteLinkRow
              key={link.inviteId}
              name={link.note ?? inviteHintText(link.tokenHint)}
              facts={[
                link.note ? inviteHintText(link.tokenHint) : null,
                inviteUsesText(t, link.useCount, link.maxUses),
                inviteExpiryText(t, intlLocale, link.expiresAt)
              ]}
              onTurnOff={async () => {
                const error = await invites.turnOff(link.inviteId)
                return error ? inviteErrorSentence(t, error) : null
              }}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
