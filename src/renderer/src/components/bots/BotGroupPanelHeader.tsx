// The top of a group's Items tab, in a bot header's shape: the group's own picture (its sidebar row's
// faces) opening its member list, its name, a counts-only line, then the filter, gear and more.
import { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Link2, Lock, LogOut, MoreHorizontal, Trash2, UserCheck, Users } from 'lucide-react'
import { Settings } from '@/components/icons/motion-line-icons'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useAppStore } from '@/store'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import { copyNewGroupInvite } from '../invites/copy-invite-link'
import { openGroupInvites } from '../invites/invite-dialog-store'
import { invitesOffered } from '../invites/invites-offered'
import { chatErrorSentence, getChatClientStore } from '../people/chat-client-store'
import { BotAvatar } from './BotAvatar'
import { BotGroupMosaic, groupMosaicBots, groupMosaicPeople } from './BotGroupMosaic'
import { closeLeftGroupTab } from './BotGroupMembersDialogUnified'
import { botQuietLine } from './BotPanelHeader'

const LazyBotGroupMembersDialog = lazy(() =>
  import('./BotGroupMembersDialog').then((module) => ({ default: module.BotGroupMembersDialog }))
)
import { BotPanelHostLine } from './BotPanelHostLine'
import { BotRowLineText, useBotRowLine } from './BotRowActivityLine'
import type { BotGroupMembersState } from './use-bot-group-members'
import { useBotGroupDelete } from './use-bot-group-delete'
import { useGroupLeaveCloseConfirm } from './use-group-leave-close-confirm'

/** Members the menu lists before it scrolls. */
const MENU_ROWS = 6
/** Names the picture's label lists before "and N more". */
const NAMED = 3

function MemberRow({ bot }: { bot: Bot }): React.JSX.Element {
  const home = useAppStore((state) =>
    selectFolderWorkspaceOnHost(state, bot.folderWorkspaceId, bot.hostId)
  )
  return (
    <DropdownMenuItem onSelect={() => void openBotHomeTab(bot)}>
      <BotAvatar bot={bot} className="size-7 shrink-0 text-sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-5">{bot.name}</span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {home ? <MemberLine bot={bot} home={home} /> : null}
        </span>
      </span>
    </DropdownMenuItem>
  )
}

/** The member's sidebar line, which says when it waits on you, works or is paused. */
function MemberLine({
  bot,
  home
}: {
  bot: Bot
  home: NonNullable<ReturnType<typeof selectFolderWorkspaceOnHost>>
}): React.JSX.Element | null {
  const { line, limit, now } = useBotRowLine(bot, home)
  return line || limit ? <BotRowLineText line={line} limit={limit} now={now} /> : null
}

export function BotGroupPanelHeader({
  group,
  unifiedGroup,
  members,
  membersState = 'shown',
  needsYou,
  working,
  next,
  now,
  filter
}: {
  group: BotGroup
  unifiedGroup?: GroupConversationView | null
  members: readonly Bot[]
  /** Whether the group saves none, all its members are read, or some still load or couldn't be read. */
  membersState?: BotGroupMembersState
  /** Every member's whole Needs you, as each one's own tab counts it. */
  needsYou: number
  working: number
  /** The members' soonest run, said while nothing waits or works. */
  next: { bot: Bot; at: number } | null
  now: number
  filter: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  // The group's own server, so an empty room still says it is down.
  const offline = useBotHostOffline(group.hostId)
  const [managing, setManaging] = useState(false)
  const deleteGroup = useBotGroupDelete()
  const peopleTiles = unifiedGroup ? groupMosaicPeople(unifiedGroup.members) : []
  const mosaicBots = unifiedGroup ? groupMosaicBots(unifiedGroup.botMembers, members) : members
  const isClosed = Boolean(unifiedGroup?.closedAt)
  const selfId = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.userId)
  const isAdmin = Boolean(
    unifiedGroup?.members.some(
      (member) =>
        member.accountId === selfId &&
        member.membershipState === 'active' &&
        (member.role === 'owner' || member.role === 'admin')
    )
  )
  const canInvite = isAdmin && !isClosed && invitesOffered()
  const { confirmLeave, confirmClose } = useGroupLeaveCloseConfirm()
  const copyInviteLink = async (): Promise<void> => {
    const error = unifiedGroup ? await copyNewGroupInvite(unifiedGroup.id) : null
    if (error) {
      toast.error(error)
    }
  }
  const leaveUnifiedGroup = async (): Promise<void> => {
    const api = getChatClientStore().api
    if (!api || !unifiedGroup || !(await confirmLeave(unifiedGroup))) {
      return
    }
    const res = await api.leaveGroup({ conversationId: unifiedGroup.id })
    if (!res.ok) {
      toast.error(chatErrorSentence(res.error))
      return
    }
    closeLeftGroupTab(unifiedGroup.id)
    toast.success(
      isClosed
        ? t('bots.groups.removedFromList', 'Removed from list')
        : t('bots.groups.leftGroup', 'Left group')
    )
  }
  const closeUnifiedGroup = async (): Promise<void> => {
    const api = getChatClientStore().api
    if (!api || !unifiedGroup || !(await confirmClose(unifiedGroup))) {
      return
    }
    const res = await api.closeGroup({ conversationId: unifiedGroup.id })
    if (!res.ok) {
      toast.error(chatErrorSentence(res.error))
      return
    }
    toast.success(t('bots.groups.closedGroup', 'Group closed'))
  }
  const names = members.slice(0, NAMED).map((bot) => bot.name)
  const membersLabel =
    members.length > NAMED
      ? t('bots.groups.panel.membersMore', 'Members: {{names}} and {{count}} more', {
          names: names.join(', '),
          count: members.length - NAMED
        })
      : t('bots.groups.panel.membersNamed', 'Members: {{names}}', { names: names.join(', ') })
  const settingsLabel = t('bots.groups.panel.settings', 'Group settings…')
  const moreLabel = t('bots.panel.more', 'More')
  const needs = t('bots.connectors.needYou', '{{count}} need you', {
    count: needsYou,
    defaultValue_one: '{{count}} needs you'
  })
  const workingText = t('sidebar.agentSummary.stateCount.working', '{{count}} working', {
    count: working,
    defaultValue_one: '{{count}} working'
  })
  const idle = botQuietLine(
    { running: null, next: next ? { name: next.bot.name, at: next.at } : null },
    now
  )
  const line = (compact: boolean): React.ReactNode =>
    needsYou > 0 || working > 0 ? (
      <>
        {needsYou > 0 ? needs : null}
        {needsYou > 0 && working > 0 ? (
          <span className="@max-[284px]:hidden">{` · ${workingText}`}</span>
        ) : working > 0 ? (
          workingText
        ) : null}
      </>
    ) : idle.short === null || compact ? (
      (idle.short ?? idle.text)
    ) : (
      <>
        <span className="@max-[284px]:hidden">{idle.text}</span>
        <span className="hidden @max-[284px]:inline">{idle.short}</span>
      </>
    )
  // Counts wait until every computer a member is on has read its bots; until then the line says what it is.
  // Members that can't be read now are the panel's to say, so the line says nothing of them.
  const counted = membersState === 'shown' || membersState === 'none'
  const unread = membersState === 'unavailable'
  const membersSentence =
    members.length > 0 && membersState !== 'partial'
      ? null
      : membersState === 'reading' || membersState === 'partial'
        ? t('emptyState.start.loadingBots', 'Loading bots')
        : t('bots.groups.panel.noMembers', 'No bots in this group')
  const fullLine =
    needsYou > 0 && working > 0
      ? `${needs} · ${workingText}`
      : needsYou > 0
        ? needs
        : working > 0
          ? workingText
          : idle.text
  return (
    <div className="flex items-center gap-2.5 px-2 pb-1 pt-1 @max-[284px]:gap-1.5">
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={counted ? membersLabel : t('bots.groups.panel.members', 'Members')}
                className="relative size-9 shrink-0 rounded-[9px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent"
              >
                <BotGroupMosaic
                  members={mosaicBots}
                  people={peopleTiles}
                  imageUrl={unifiedGroup?.groupAvatarAsset}
                />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start" sideOffset={4}>
            {t('bots.groups.panel.members', 'Members')}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>
            {counted
              ? t('bots.groups.panel.membersCount', 'Members {{count}}', { count: members.length })
              : t('bots.groups.panel.members', 'Members')}
          </DropdownMenuLabel>
          <div
            className="scrollbar-sleek overflow-y-auto"
            style={{ maxHeight: `${MENU_ROWS * 2.75}rem` }}
          >
            {members.map((bot) => (
              <MemberRow key={bot.id} bot={bot} />
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <div className="truncate text-sm font-semibold leading-5">
            {unifiedGroup?.title ?? group.name}
          </div>
          {isClosed ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {t('bots.groups.closedBadge', 'Closed')}
            </span>
          ) : null}
        </div>
        <BotPanelHostLine
          hostId={group.hostId}
          offline={offline}
          title={unread ? undefined : (membersSentence ?? fullLine)}
        >
          {(compact) =>
            // Beside the host's name (compact) the line stands without a status; alone, an unseen word
            // keeps its height.
            unread ? (
              compact ? null : (
                <span aria-hidden className="invisible">
                  {t('bots.groups.panel.members', 'Members')}
                </span>
              )
            ) : (
              (membersSentence ?? line(compact))
            )
          }
        </BotPanelHostLine>
      </div>
      {filter}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={settingsLabel}
            onClick={() => setManaging(true)}
          >
            <Settings />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {settingsLabel}
        </TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={moreLabel}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {moreLabel}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setManaging(true)}>
            <Users />
            {t('bots.groups.manageMembersMenu', 'Manage members…')}
          </DropdownMenuItem>
          {unifiedGroup && canInvite ? (
            <DropdownMenuItem onSelect={() => void copyInviteLink()}>
              <Link2 />
              {t('bots.groups.copyInviteLink', 'Copy invite link')}
            </DropdownMenuItem>
          ) : null}
          {unifiedGroup && canInvite ? (
            <DropdownMenuItem onSelect={() => openGroupInvites(unifiedGroup.id)}>
              <UserCheck />
              {t('invites.group.manageMenu', 'Invites and requests…')}
            </DropdownMenuItem>
          ) : null}
          {unifiedGroup && !isClosed ? (
            <DropdownMenuItem onSelect={() => void closeUnifiedGroup()}>
              <Lock />
              {t('bots.groups.closeGroup', 'Close group')}
            </DropdownMenuItem>
          ) : null}
          {unifiedGroup ? (
            <DropdownMenuItem variant="destructive" onSelect={() => void leaveUnifiedGroup()}>
              {isClosed ? <Trash2 /> : <LogOut />}
              {isClosed
                ? t('bots.groups.removeFromList', 'Remove from list')
                : t('bots.groups.leaveGroup', 'Leave group')}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem variant="destructive" onSelect={() => void deleteGroup(group)}>
              <Trash2 />
              {t('bots.groups.deleteGroupMenu', 'Delete group…')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {managing ? (
        <Suspense fallback={null}>
          <LazyBotGroupMembersDialog
            group={unifiedGroup ? undefined : group}
            unifiedGroup={unifiedGroup ?? undefined}
            onClose={() => setManaging(false)}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
