// A group's invite links, for its owner and admins: make one and choose what it shows, answer the people
// who asked to join, and change or turn off links that are already out there.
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
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { ConversationId, GroupInviteView } from '../../../../shared/conversations/chat-view'
import { PERSONAL_INVITE_DEFAULT_DAYS } from '../../../../shared/invites/invite-view'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import { GroupJoinRequests } from './GroupJoinRequests'
import { InviteChoice, inviteExpiryChoices } from './InviteChoice'
import {
  InviteFreshLink,
  InviteRowsLoading,
  InviteSectionTitle,
  InviteSwitchRow,
  SoftPanel
} from './InviteDialogParts'
import { InviteLinkRow } from './InviteLinkRow'
import { groupInviteErrorSentence } from './invite-copy'
import { inviteExpiryText, inviteHintText, inviteUsesText } from './invite-link-facts'
import { useGroupInvites, type GroupInviteChoices, type GroupInvites } from './use-group-invites'

export function GroupInviteDialog({
  conversationId,
  onClose
}: {
  conversationId: ConversationId
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const invites = useGroupInvites(conversationId)
  const group = useUnifiedGroups().groups.find((entry) => entry.id === conversationId)
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="form"
        surface="raised"
        steadyTop
        showCloseButton
        data-invite-dialog="group"
      >
        <DialogHeader>
          <DialogTitle>
            {group
              ? t('invites.group.manageTitle', 'Invite to {{group}}', { group: group.title })
              : t('invites.group.manageTitleUnnamed', 'Group invite links')}
          </DialogTitle>
          <DialogDescription>
            {t('invites.group.manageDetail', 'Anyone with a link can use it until it ends.')}
          </DialogDescription>
        </DialogHeader>
        <GroupJoinRequests invites={invites} />
        {invites.fresh ? (
          <InviteFreshLink
            url={invites.fresh.url}
            copied={invites.fresh.copied}
            onAnother={invites.clearFresh}
          />
        ) : (
          <NewGroupLink invites={invites} />
        )}
        <ActiveGroupLinks invites={invites} />
      </DialogContent>
    </Dialog>
  )
}

/** What a link shows and asks, the same for a new link and for one already shared. */
function GroupLinkChoices({
  choices,
  disabled,
  onChange
}: {
  choices: GroupInviteChoices
  disabled?: boolean
  onChange: (change: Partial<GroupInviteChoices>) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <InviteSwitchRow
        label={t('invites.group.showName', 'Show the group’s name')}
        detail={
          choices.showNameInPreview
            ? t('invites.group.showNameOn', 'Anyone who opens the link sees it.')
            : t('invites.group.showNameOff', 'They see “Private group” until they’re in.')
        }
        checked={choices.showNameInPreview}
        disabled={disabled}
        onChange={(showNameInPreview) => onChange({ showNameInPreview })}
      />
      <InviteSwitchRow
        label={t('invites.group.approve', 'Approve each person')}
        detail={
          choices.requiresApproval
            ? t('invites.group.approveOn', 'An owner or admin lets them in.')
            : t('invites.group.approveOff', 'They join as soon as they accept.')
        }
        checked={choices.requiresApproval}
        disabled={disabled}
        onChange={(requiresApproval) => onChange({ requiresApproval })}
      />
    </>
  )
}

function NewGroupLink({ invites }: { invites: GroupInvites }): React.JSX.Element {
  const t = useTranslate()
  const [choices, setChoices] = useState<GroupInviteChoices>({
    showNameInPreview: true,
    requiresApproval: false
  })
  const [days, setDays] = useState(String(PERSONAL_INVITE_DEFAULT_DAYS))
  const { creating, createError } = invites
  return (
    <SoftPanel className="space-y-2.5">
      <GroupLinkChoices
        choices={choices}
        disabled={creating}
        onChange={(change) => setChoices((current) => ({ ...current, ...change }))}
      />
      <InviteChoice
        label={t('invites.expiresAfter', 'Expires after')}
        value={days}
        options={inviteExpiryChoices(t)}
        disabled={creating}
        onChange={setDays}
      />
      {createError ? <DialogError>{groupInviteErrorSentence(t, createError)}</DialogError> : null}
      <div className="flex justify-end pt-0.5">
        <Button
          type="button"
          size="sm"
          busy={creating}
          busyLabel={t('invites.create', 'Create and copy link')}
          onClick={() => invites.create({ ...choices, days: Number(days) })}
        >
          {t('invites.create', 'Create and copy link')}
        </Button>
      </div>
    </SoftPanel>
  )
}

function ActiveGroupLinks({ invites }: { invites: GroupInvites }): React.JSX.Element | null {
  const t = useTranslate()
  const { links, listError } = invites
  if (links?.length === 0 && !listError) {
    return null
  }
  return (
    <section className="mt-1 min-w-0 px-3">
      <InviteSectionTitle>{t('invites.active', 'Active links')}</InviteSectionTitle>
      {listError ? (
        <div className="mt-1.5 text-xs text-muted-foreground">
          <EmptyStateFailedLine
            title={groupInviteErrorSentence(t, listError)}
            onRetry={invites.reload}
          />
        </div>
      ) : links === null ? (
        <div className="mt-2">
          <InviteRowsLoading />
        </div>
      ) : (
        <ul className="mt-0.5 max-h-72 overflow-y-auto scrollbar-sleek">
          {links.map((link) => (
            <GroupLinkRow key={link.inviteId} link={link} invites={invites} />
          ))}
        </ul>
      )}
    </section>
  )
}

function GroupLinkRow({
  link,
  invites
}: {
  link: GroupInviteView
  invites: GroupInvites
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = (next: Partial<GroupInviteChoices>): void => {
    setSaving(true)
    setError(null)
    void invites.update(link.inviteId, next).then((failure) => {
      setSaving(false)
      setError(failure ? groupInviteErrorSentence(t, failure) : null)
    })
  }
  return (
    <InviteLinkRow
      name={inviteHintText(link.tokenHint)}
      facts={[
        inviteUsesText(t, link.useCount, link.maxUses),
        inviteExpiryText(t, intlLocale, link.expiresAt),
        link.showNameInPreview ? null : t('invites.group.nameHidden', 'Name hidden'),
        link.requiresApproval ? t('invites.group.needsApproval', 'Needs approval') : null
      ]}
      onTurnOff={async () => {
        const failure = await invites.turnOff(link.inviteId)
        return failure ? groupInviteErrorSentence(t, failure) : null
      }}
      actions={
        <Button
          type="button"
          variant="ghost-muted-disclosure"
          size="toolbar"
          aria-expanded={editing}
          onClick={() => setEditing((open) => !open)}
        >
          {t('invites.group.edit', 'Edit')}
        </Button>
      }
    >
      {editing ? (
        <SoftPanel className="mt-1.5 space-y-2.5">
          <GroupLinkChoices choices={link} disabled={saving} onChange={change} />
          {error ? <DialogError>{error}</DialogError> : null}
        </SoftPanel>
      ) : null}
    </InviteLinkRow>
  )
}
