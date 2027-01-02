// What an invite leads to, before it is accepted: the person or the group, and what the sender wrote.
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import type { InvitePreview } from '../../../../shared/invites/invite-view'
import { BotAvatarTile } from '../bots/BotAvatar'
import { formatUnifiedGroupMemberCount } from '../bots/unified-group-member-count'
import { PersonAvatar } from '../people/PersonAvatar'
import { inviteFace, SoftPanel } from './InviteDialogParts'
import { inviteExpiryText } from './invite-link-facts'

const FACE_CLASS = 'size-11 shrink-0 text-base'

/** `brief` leaves out what only matters before accepting: the note, the expiry and the approval. */
export function InvitePreviewCard({
  preview,
  brief = false
}: {
  preview: InvitePreview
  brief?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { inviter, group } = preview
  if (!group && !inviter) {
    return null
  }
  const expiry = inviteExpiryText(t, intlLocale, preview.expiresAt)
  const approval = group?.requiresApproval
    ? t('invites.approvalNeeded', 'An owner or admin has to let you in.')
    : null
  return (
    <SoftPanel data-invite-preview={preview.kind ?? ''}>
      <div className="flex min-w-0 items-center gap-3">
        {group ? (
          <BotAvatarTile
            src={generatedAvatar('glass', group.avatarSeed ?? 'group', false).src}
            fallback=""
            className={FACE_CLASS}
          />
        ) : inviter ? (
          <PersonAvatar
            face={inviteFace(inviter.avatarUrl, inviter.avatarSeed ?? inviter.name)}
            name={inviter.name}
            className={FACE_CLASS}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm leading-5 font-semibold">
            {group ? (group.name ?? t('invites.privateGroup', 'Private group')) : inviter?.name}
          </p>
          <p className="truncate text-xs leading-4 text-muted-foreground">
            {group ? groupCounts(t, group) : inviter?.handle ? `@${inviter.handle}` : null}
          </p>
        </div>
      </div>
      {preview.note && !brief ? (
        <p
          data-invite-note=""
          className="mt-3 max-h-40 overflow-y-auto text-[13px] leading-[18px] break-words whitespace-pre-wrap scrollbar-sleek"
        >
          {preview.note}
        </p>
      ) : null}
      {brief ? null : (
        <div className="mt-3 space-y-0.5 text-xs leading-4 text-muted-foreground empty:hidden">
          {group && inviter ? (
            <p className="break-words">
              {t('invites.invitedBy', 'Invited by {{name}}', { name: inviter.name })}
            </p>
          ) : null}
          {approval ? <p>{approval}</p> : null}
          {expiry ? <p>{expiry}</p> : null}
        </div>
      )}
    </SoftPanel>
  )
}

function groupCounts(t: Translate, group: NonNullable<InvitePreview['group']>): string | null {
  return group.memberCount === null && group.botCount === null
    ? null
    : formatUnifiedGroupMemberCount(t, group.memberCount ?? 0, group.botCount ?? 0)
}
