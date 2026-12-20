import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import { canManageMembers, effectiveInviteState } from './shared-spaces-model'
import { expiryLabel, inviteStatusLabel, roleAccessLabel, roleLabel } from './shared-spaces-labels'
import type { SpaceDetail } from './use-space-detail'
import {
  botMemberDetail,
  memberDetail,
  memberTitle,
  SpaceMemberAvatar,
  type SpaceMemberPresence
} from './SpacePeoplePanel'
import { SpaceRow, SpaceSectionTitle } from './space-rows'

export function SpaceMembersTab({
  detail,
  bots,
  viewerAccountId,
  presence,
  accountName,
  onManageAccess
}: {
  detail: SpaceDetail
  bots: readonly GroupBotMemberView[]
  viewerAccountId: string | null
  presence?: SpaceMemberPresence
  accountName: (accountId: string) => string | null
  onManageAccess: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { space } = detail
  const active = detail.members.filter((member) => member.state === 'active')
  const manage = canManageMembers(space)
  return (
    <>
      <section className="flex flex-col gap-1">
        <SpaceSectionTitle
          action={
            manage ? (
              <Button type="button" variant="ghost" size="toolbar" onClick={onManageAccess}>
                {t('sharedSpaces.manageAccess', 'Manage access')}
              </Button>
            ) : null
          }
        >
          {t('sharedSpaces.members', 'Members')}
        </SpaceSectionTitle>
        {active.map((member) => (
          <SpaceRow
            key={member.accountId}
            leading={<SpaceMemberAvatar member={member} />}
            title={memberTitle(member, viewerAccountId, presence, t)}
            detail={memberDetail(member, viewerAccountId, presence, t)}
            trailing={
              <span className="text-settings-detail text-muted-foreground">
                {roleAccessLabel(member.role, t)}
              </span>
            }
          />
        ))}
        {bots.map((bot) => (
          <SpaceRow
            key={bot.botId}
            leading={<CarriedBotAvatar name={bot.displayName} className="size-8" />}
            title={bot.displayName}
            detail={botMemberDetail(space, t)}
          />
        ))}
      </section>
      {manage && detail.invites.length > 0 ? (
        <section className="flex flex-col gap-1">
          <SpaceSectionTitle>{t('sharedSpaces.invitations', 'Invitations')}</SpaceSectionTitle>
          {detail.invites.map((invite) => {
            const state = effectiveInviteState(invite)
            return (
              <SpaceRow
                key={invite.inviteId}
                title={accountName(invite.recipientAccountId) ?? invite.recipientAccountId}
                detail={`${roleLabel(invite.role, t)} · ${expiryLabel(invite.expiresAt, t)}`}
                trailing={
                  <StatusBadge
                    tone={
                      state === 'pending' ? 'warning' : state === 'accepted' ? 'success' : 'neutral'
                    }
                  >
                    {inviteStatusLabel(state, t)}
                  </StatusBadge>
                }
              />
            )
          })}
        </section>
      ) : null}
    </>
  )
}
