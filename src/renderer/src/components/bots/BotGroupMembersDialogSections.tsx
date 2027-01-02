// Presentational picker sections and footer actions for `BotGroupMembersDialog`.
import { Check, Lock, LogOut, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import type {
  GroupBotMemberView,
  GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ContactView } from '../people/people-view-model'
import { invitesOffered } from '../invites/invites-offered'
import { OnlinePresenceDot, PersonAvatar } from '../people/PersonAvatar'
import { BotAvatarTile } from './BotAvatar'
import {
  BotGroupMosaic,
  groupBotAvatarSrc,
  groupBotFaceSrc,
  personFaceOf,
  type GroupMosaicBotMember,
  type GroupMosaicPersonTile
} from './BotGroupMosaic'
import { BotNameSuggestion, takeSuggestionOnTab } from './BotNameSuggestion'
import { filterByName } from './BotPickList'
import { closeUnifiedGroupAction, leaveUnifiedGroupAction } from './BotGroupMembersDialogUnified'
import { GroupPeopleInviteActions } from './GroupPeopleInviteActions'
import { useGroupLeaveCloseConfirm } from './use-group-leave-close-confirm'

export function BotGroupFilterStatus({
  show,
  query,
  bots
}: {
  show: boolean
  query: string
  bots: readonly { name: string }[]
}) {
  const t = useTranslate()
  const noMatches = query.trim() !== '' && filterByName(bots, query, (bot) => bot.name).length === 0
  return show ? (
    <p
      role="status"
      aria-atomic="true"
      className={noMatches ? 'px-2 py-1.5 text-xs text-muted-foreground' : 'sr-only'}
    >
      {noMatches ? t('bots.search.noMatches', 'No matches') : null}
    </p>
  ) : null
}

export function UnifiedGroupPeoplePicker({
  contacts,
  selectedPeople,
  unifiedGroup,
  selfAccountId,
  saving,
  onTogglePerson,
  onCopyInvite
}: {
  contacts: readonly ContactView[]
  selectedPeople: readonly AccountId[]
  unifiedGroup?: GroupConversationView
  selfAccountId?: AccountId | null
  saving: boolean
  onTogglePerson: (accountId: AccountId) => void
  onCopyInvite: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const activeOtherMembers = unifiedGroup
    ? unifiedGroup.members.filter(
        (m) => m.membershipState === 'active' && m.accountId !== selfAccountId
      )
    : []
  // The service lets only the owner and admins make links.
  const self = unifiedGroup?.members.find((m) => m.accountId === selfAccountId)
  const canInvite =
    invitesOffered() &&
    !unifiedGroup?.closedAt &&
    self?.membershipState === 'active' &&
    (self.role === 'owner' || self.role === 'admin')
  // The first person can come through a link, so its place shows before anyone is in the list.
  if (contacts.length === 0 && activeOtherMembers.length === 0 && !canInvite) {
    return null
  }
  return (
    <div className="mb-3 flex flex-col gap-1">
      <div className="flex items-center justify-between px-2 py-0.5 text-xs font-medium text-muted-foreground">
        <span>{t('bots.groups.peopleSection', 'People')}</span>
        {canInvite && unifiedGroup ? (
          <GroupPeopleInviteActions conversationId={unifiedGroup.id} onCopy={onCopyInvite} />
        ) : null}
      </div>
      {contacts.map((contact) => {
        const checked = selectedPeople.includes(contact.id)
        const existingMember = unifiedGroup?.members.find(
          (m) => m.accountId === contact.id && m.membershipState === 'active'
        )
        return (
          <div
            key={contact.id}
            className={cn(
              'flex min-h-9 w-full items-center gap-1.5 rounded-lg px-2 py-1 transition-colors',
              checked ? 'bg-muted/65 dark:bg-muted/40' : 'hover:bg-muted/40'
            )}
          >
            <button
              type="button"
              disabled={saving || Boolean(unifiedGroup?.closedAt)}
              onClick={() => onTogglePerson(contact.id)}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none disabled:opacity-50"
            >
              <PersonAvatar face={contact.face} name={contact.name} className="size-6 text-2xs" />
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
                  {contact.name}
                </span>
                <OnlinePresenceDot online={contact.presence.kind === 'online'} />
              </span>
              {existingMember?.role === 'owner' || existingMember?.role === 'admin' ? (
                <span className="rounded bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                  {existingMember.role === 'owner'
                    ? t('bots.groups.roleOwner', 'Owner')
                    : t('bots.groups.roleAdmin', 'Admin')}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              disabled={saving || Boolean(unifiedGroup?.closedAt)}
              onClick={() => onTogglePerson(contact.id)}
              className="flex size-5 shrink-0 items-center justify-center"
            >
              {checked ? (
                <Check className="size-3.5 text-foreground" />
              ) : (
                <span className="size-3.5 rounded-full border border-border/80" />
              )}
            </button>
          </div>
        )
      })}
      {activeOtherMembers
        .filter((m) => !contacts.some((c) => c.id === m.accountId))
        .map((member) => {
          const displayName = member.displayName || member.accountId
          return (
            <div
              key={member.accountId}
              className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-muted/40 px-2 py-1"
            >
              <PersonAvatar
                face={personFaceOf(member.accountId, member.avatarUrl)}
                name={displayName}
                className="size-6 text-2xs"
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                {displayName}
              </span>
            </div>
          )
        })}
    </div>
  )
}

export function UnifiedGroupOtherBotsList({
  bots,
  members
}: {
  bots: readonly GroupBotMemberView[]
  members: GroupConversationView['members']
}): React.JSX.Element | null {
  const t = useTranslate()
  const activeBots = bots.filter((bot) => bot.membershipState === 'active')
  if (activeBots.length === 0) {
    return null
  }
  return (
    <div className="mb-3 flex flex-col gap-1">
      <div className="px-2 py-0.5 text-xs font-medium text-muted-foreground">
        {t('bots.groups.otherInvitedBots', 'Invited bots from others')}
      </div>
      {activeBots.map((bot) => {
        const owner = members.find((m) => m.accountId === bot.ownerAccountId)
        const ownerName = owner?.displayName || bot.ownerAccountId
        return (
          <div
            key={bot.botId}
            data-other-invited-bot={bot.botId}
            className="flex min-h-9 items-center gap-2.5 rounded-lg bg-muted/40 px-2 py-1"
          >
            <BotAvatarTile
              src={groupBotAvatarSrc(bot)}
              fallbackSrc={groupBotFaceSrc(bot)}
              fallback={botInitial(bot.displayName)}
              className="size-6 shrink-0 rounded-[17%] text-xs"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium leading-tight text-foreground">
                {bot.displayName}
              </span>
              <span className="block truncate text-xs leading-tight text-muted-foreground">
                {t('bots.groups.ownerAttribution', 'Owner · {{owner}}', { owner: ownerName })}
                {bot.mentionableBy === 'owner'
                  ? ` · ${t('bots.groups.onlyOwnerCanMention', 'Only {{owner}} can mention it', { owner: ownerName })}`
                  : ''}
              </span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function BotGroupNameBar({
  picked,
  peopleTiles,
  imageUrl,
  name,
  suggestion,
  isEditing,
  onNameChange,
  onSubmit
}: {
  picked: readonly GroupMosaicBotMember[]
  peopleTiles: readonly GroupMosaicPersonTile[]
  imageUrl?: string | null
  name: string
  suggestion: string | null
  isEditing: boolean
  onNameChange: (next: string) => void
  onSubmit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="-mb-1.5 shrink-0">
      <div className="flex items-center gap-2.5">
        <BotGroupMosaic
          members={picked}
          people={peopleTiles}
          imageUrl={imageUrl}
          className="size-10"
        />
        <Label htmlFor="bot-group-name" className="sr-only">
          {t('bots.groups.name', 'Name')}
        </Label>
        <Input
          id="bot-group-name"
          variant="name"
          autoFocus={!isEditing}
          autoComplete="off"
          spellCheck={false}
          value={name}
          maxLength={BOT_GROUP_NAME_MAX_LENGTH}
          placeholder={t('bots.groups.namePlaceholder', 'Name your group')}
          onChange={(event) => onNameChange(event.target.value)}
          onKeyDown={(event) => {
            if (!takeSuggestionOnTab(event, suggestion, onNameChange) && event.key === 'Enter') {
              onSubmit()
            }
          }}
        />
      </div>
      <BotNameSuggestion suggestion={suggestion} onTake={onNameChange} compact />
    </div>
  )
}

export function BotOnlyICanMentionButton({
  botId,
  ownerOnly,
  disabled,
  onToggle
}: {
  botId: string
  ownerOnly: boolean
  disabled: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant={ownerOnly ? 'secondary' : 'ghost-muted'}
      size="xs"
      aria-pressed={ownerOnly}
      data-only-i-can-mention={botId}
      disabled={disabled}
      onClick={onToggle}
    >
      {t('bots.groups.onlyICanMention', 'Only I can mention it')}
    </Button>
  )
}

export function BotGroupDialogFooter({
  unifiedGroup,
  group,
  isEditing,
  saving,
  missing,
  unchanged,
  setSaving,
  setError,
  onDeleteGroup,
  onSave,
  onClose
}: {
  unifiedGroup?: GroupConversationView
  group?: { id: string }
  isEditing: boolean
  saving: boolean
  missing: string | null
  unchanged: boolean
  setSaving: (v: boolean) => void
  setError: (e: string) => void
  onDeleteGroup: () => void
  onSave: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { confirmLeave, confirmClose } = useGroupLeaveCloseConfirm()
  const runUnified = (action: () => Promise<string | null>) => {
    setSaving(true)
    void action().then((err) => {
      if (err) {
        setError(err)
        setSaving(false)
      } else {
        onClose()
      }
    })
  }
  return (
    <DialogFooter variant="bar" className="shrink-0 flex-row flex-wrap items-center justify-end">
      {unifiedGroup ? (
        <div className="mr-auto flex items-center gap-1">
          {!unifiedGroup.closedAt ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() =>
                void confirmClose(unifiedGroup).then(
                  (ok) => ok && runUnified(() => closeUnifiedGroupAction(unifiedGroup))
                )
              }
            >
              <Lock className="size-3.5" />
              {t('bots.groups.closeGroup', 'Close group')}
            </Button>
          ) : null}
          <Button
            variant="ghost-destructive"
            size="sm"
            disabled={saving}
            onClick={() =>
              void confirmLeave(unifiedGroup).then(
                (ok) => ok && runUnified(() => leaveUnifiedGroupAction(unifiedGroup))
              )
            }
          >
            {unifiedGroup.closedAt ? (
              <Trash2 className="size-3.5" />
            ) : (
              <LogOut className="size-3.5" />
            )}
            {unifiedGroup.closedAt
              ? t('bots.groups.removeFromList', 'Remove from list')
              : t('bots.groups.leaveGroup', 'Leave group')}
          </Button>
        </div>
      ) : group ? (
        <Button
          variant="ghost-destructive"
          size="sm"
          className="mr-auto"
          disabled={saving}
          onClick={onDeleteGroup}
        >
          {t('bots.groups.deleteGroup', 'Delete group')}
        </Button>
      ) : null}
      {missing ? <span className="mr-auto text-xs text-muted-foreground">{missing}</span> : null}
      <div className="ml-auto flex max-w-full items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
          {t('bots.groups.cancel', 'Cancel')}
        </Button>
        <Button
          size="sm"
          onClick={onSave}
          disabled={missing !== null || unchanged}
          busy={saving}
          busyLabel={t('bots.groups.saving', 'Saving…')}
        >
          {isEditing ? t('bots.groups.save', 'Save') : t('bots.groups.create', 'Create')}
        </Button>
      </div>
    </DialogFooter>
  )
}
