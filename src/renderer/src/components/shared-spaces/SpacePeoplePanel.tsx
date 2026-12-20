import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import { OnlinePresenceDot, PersonAvatar } from '../people/PersonAvatar'
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { SpaceInvite, SpaceMember, SpaceSummary } from './shared-spaces-model'
import { canManageMembers, inviteIsOpen } from './shared-spaces-model'
import { roleAccessLabel, roleLabel } from './shared-spaces-labels'
import { SpaceRow } from './space-rows'

export type SpaceMemberPresence = (accountId: string) => 'online' | 'offline' | 'unknown'

export function memberDetail(
  member: SpaceMember,
  viewerAccountId: string | null,
  presence: SpaceMemberPresence | undefined,
  t: ReturnType<typeof useTranslate>
): string {
  const parts = [roleLabel(member.role, t)]
  if (member.accountId === viewerAccountId) {
    parts.push(t('sharedSpaces.you', 'You'))
  } else if (presence?.(member.accountId) === 'online') {
    parts.push(t('sharedSpaces.online', 'Online'))
  }
  return parts.join(' · ')
}

export function displayNameOf(member: SpaceMember, t: ReturnType<typeof useTranslate>): string {
  return member.displayName?.trim() || t('sharedSpaces.unnamedPerson', 'Knotport user')
}

export function memberTitle(
  member: SpaceMember,
  viewerAccountId: string | null,
  presence: SpaceMemberPresence | undefined,
  t: ReturnType<typeof useTranslate>
): React.JSX.Element {
  const online = member.accountId !== viewerAccountId && presence?.(member.accountId) === 'online'
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <span className="min-w-0 truncate">{displayNameOf(member, t)}</span>
      <OnlinePresenceDot online={online} />
    </span>
  )
}

export function SpaceMemberAvatar({ member }: { member: SpaceMember }): React.JSX.Element {
  return (
    <PersonAvatar
      className="size-8"
      name={member.displayName ?? member.accountId}
      face={{ kind: 'generated', seed: member.accountId }}
    />
  )
}

export function botMemberDetail(space: SpaceSummary, t: ReturnType<typeof useTranslate>): string {
  return space.kind === 'group'
    ? t('sharedSpaces.botCanPost', 'Can post approved results')
    : t('sharedSpaces.botInChat', 'Bot in this chat')
}

export function SpacePeoplePanel({
  space,
  members,
  invites,
  bots,
  viewerAccountId,
  presence,
  onManageAccess
}: {
  space: SpaceSummary
  members: readonly SpaceMember[]
  invites: readonly SpaceInvite[]
  bots: readonly GroupBotMemberView[]
  viewerAccountId: string | null
  presence?: SpaceMemberPresence
  onManageAccess: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const active = members.filter((member) => member.state === 'active')
  const pending = invites.filter(inviteIsOpen)
  const manage = canManageMembers(space)

  return (
    <aside
      aria-label={t('sharedSpaces.peopleAndBotsTitle', 'People and bots')}
      className="flex w-72 shrink-0 flex-col gap-5 overflow-y-auto bg-settings-surface-subtle px-4 py-4 scrollbar-sleek @max-5xl:hidden"
    >
      <section className="flex flex-col gap-1">
        <h3 className="px-2 pb-1 text-settings-heading font-semibold text-foreground">
          {t('sharedSpaces.peopleAndBotsTitle', 'People and bots')}
        </h3>
        {active.map((member) => (
          <SpaceRow
            key={member.accountId}
            leading={<SpaceMemberAvatar member={member} />}
            title={memberTitle(member, viewerAccountId, presence, t)}
            detail={memberDetail(member, viewerAccountId, presence, t)}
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
        {pending.length > 0 ? (
          <p className="px-2 pt-1 text-settings-caption text-muted-foreground">
            {t('sharedSpaces.pendingInvites', '{{count}} invitations pending', {
              count: pending.length
            })}
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-2 px-2">
        <h3 className="text-settings-heading font-semibold text-foreground">
          {t('sharedSpaces.accessHeading', 'Access')}
        </h3>
        <p className="flex items-center gap-1.5 text-settings-detail text-muted-foreground">
          <Lock aria-hidden className="size-3.5" />
          {space.kind === 'direct'
            ? t('sharedSpaces.directOnly', 'You and one other person')
            : t('sharedSpaces.membersOnly', 'Members only')}
        </p>
        {manage ? (
          <Button
            type="button"
            variant="secondary"
            size="toolbar"
            className="self-start"
            onClick={onManageAccess}
          >
            {t('sharedSpaces.manageAccess', 'Manage access')}
          </Button>
        ) : (
          <p className="text-settings-detail text-muted-foreground">
            {t('sharedSpaces.yourAccess', 'You: {{role}} · {{access}}', {
              role: roleLabel(space.role, t),
              access: roleAccessLabel(space.role, t)
            })}
          </p>
        )}
      </section>
    </aside>
  )
}
