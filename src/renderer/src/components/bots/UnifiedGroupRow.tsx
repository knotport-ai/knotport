// Sidebar row for a unified `GroupConversationView` (0+ other people, 0+ Bots, closed badge,
// mixed person + bot mosaic, and leave/close/invite context menu).
import React, { useMemo } from 'react'
import {
  Link2,
  Lock,
  LogOut,
  MessageSquarePlus,
  Pin,
  PinOff,
  Trash2,
  UserCheck,
  Users
} from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { QuietActivityDot } from '@/attention/unread/QuietActivityDot'
import { MutedIndicator } from '@/components/sidebar/MutedIndicator'
import { MuteMenuItem } from '@/components/sidebar/MuteMenuItem'
import { SidebarActiveDot } from '@/components/sidebar/SidebarActiveDot'
import { SidebarPinnedIndicator } from '@/components/sidebar/SidebarPinnedIndicator'
import { groupStarKey } from '@/components/sidebar/pages/sidebar-star-keys'
import { StarMenuItem } from '@/components/sidebar/pages/StarMenuItem'
import { isGroupPinned } from '@/components/sidebar/sidebar-pin-sorting'
import {
  SIDEBAR_ROW_PICTURE_CLASS_NAME,
  SIDEBAR_ROW_PICTURE_COLUMN_CLASS_NAME
} from '@/components/sidebar/sidebar-row-picture'
import { WORKTREE_CARD_SURFACE_CLASS_NAME } from '@/components/sidebar/workspace-card/surface/worktree-card-surface'
import { SidebarRowName } from '../sidebar/SidebarRowName'
import type { Bot } from '../../../../shared/bot-types'
import {
  isBotInviteRequestMessage,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import {
  ConversationExpandChevron,
  ConversationSidebarSubtree,
  ConversationStatusSummaryBadges
} from '../conversations/ConversationSidebarTree'
import { preloadGroupChatPage } from '../conversations/conversation-page-preload'
import { useConversationSidebarTree } from '../conversations/use-conversation-sidebar-tree'
import { copyNewGroupInvite } from '../invites/copy-invite-link'
import { openGroupInvites } from '../invites/invite-dialog-store'
import { invitesOffered } from '../invites/invites-offered'
import { chatErrorSentence, getChatClientStore } from '../people/chat-client-store'
import { useConversationMute } from '../people/use-conversation-mute'
import { BotGroupMosaic, groupMosaicBots, groupMosaicPeople } from './BotGroupMosaic'
import { BotSidebarRowPicture } from './BotSidebarRow'
import { closeLeftGroupTab } from './BotGroupMembersDialogUnified'
import { useGroupLeaveCloseConfirm } from './use-group-leave-close-confirm'
import { formatGroupEventText } from './UnifiedGroupChatParts'
import { formatGroupAttachmentPreview } from './unified-group-attachment-preview'
import { formatUnifiedGroupMemberCount } from './unified-group-member-count'
export { formatUnifiedGroupMemberCount } from './unified-group-member-count'

export function UnifiedGroupRow({
  group,
  accountId,
  localBots,
  isActive,
  onSelect,
  onManageMembers,
  onThreadActivated
}: {
  group: GroupConversationView
  accountId: AccountId | null
  localBots: readonly Bot[]
  isActive: boolean
  onSelect: () => void
  onManageMembers: () => void
  onThreadActivated?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const pinned = useAppStore((s) => isGroupPinned(s.pinnedGroupIds, group.id))
  const togglePinnedGroup = useAppStore((s) => s.togglePinnedGroup)
  const mute = useConversationMute(group)
  const activePeople = group.members.filter((m) => m.membershipState === 'active')
  const activeBots = group.botMembers.filter((b) => b.membershipState === 'active')
  const botTiles = groupMosaicBots(group.botMembers, localBots)
  const peopleTiles = groupMosaicPeople(group.members)
  const isClosed = group.closedAt !== null
  const { confirmLeave, confirmClose } = useGroupLeaveCloseConfirm()
  const selfMember = accountId ? activePeople.find((m) => m.accountId === accountId) : undefined
  const isAdmin = selfMember?.role === 'owner' || selfMember?.role === 'admin'
  const origin = useMemo(
    () =>
      accountId
        ? {
            kind: 'group' as const,
            accountId,
            originId: group.id,
            conversationId: group.id
          }
        : null,
    [accountId, group.id]
  )
  const tree = useConversationSidebarTree({
    origin,
    conversationId: group.id,
    botMembers: group.botMembers,
    extraNeedsYouCount: group.needsYouCount,
    isConversationActive: isActive
  })
  const showRowActive = isActive && !tree.hasActiveVisibleChild
  const titleActive = isActive || tree.hasActiveVisibleChild

  const statusSubtitle =
    tree.counts.needsYou === 1
      ? t('conversations.sidebar.needsYouOne', '1 needs you')
      : tree.counts.needsYou > 0
        ? t('conversations.sidebar.needsYouCount', '{{count}} need you', {
            count: tree.counts.needsYou
          })
        : null

  const lastMessageBody =
    group.lastMessage && !isBotInviteRequestMessage(group.lastMessage)
      ? group.lastMessage.kind === 'event' || group.lastMessage.senderKind === 'system'
        ? formatPlainTextPreview(formatGroupEventText(group.lastMessage, group, t))
        : formatPlainTextPreview(group.lastMessage.body) ||
          formatGroupAttachmentPreview(group.lastMessage, { group, accountId, localBots, t })
      : ''
  const closedByName = group.closedByAccountId
    ? group.members.find((m) => m.accountId === group.closedByAccountId)?.displayName?.trim()
    : undefined
  const closedFallback = closedByName
    ? t('bots.groups.eventClosed', '{{actor}} closed the group', { actor: closedByName })
    : t('bots.groups.closedBadge', 'Closed')
  const subtitle = isClosed
    ? lastMessageBody || closedFallback
    : (statusSubtitle ??
      (lastMessageBody
        ? lastMessageBody
        : formatUnifiedGroupMemberCount(t, activePeople.length, activeBots.length)))

  const canInvite = isAdmin && !isClosed && invitesOffered()
  const handleCopyInvite = async (): Promise<void> => {
    const error = await copyNewGroupInvite(group.id)
    if (error) {
      toast.error(error)
    }
  }

  const handleLeave = async (): Promise<void> => {
    const api = getChatClientStore().api
    if (!api || !(await confirmLeave(group))) {
      return
    }
    const res = await api.leaveGroup({ conversationId: group.id })
    if (!res.ok) {
      toast.error(chatErrorSentence(res.error))
      return
    }
    closeLeftGroupTab(group.id)
    useAppStore.getState().removePinnedGroup(group.id)
    toast.success(
      isClosed
        ? t('bots.groups.removedFromList', 'Removed from list')
        : t('bots.groups.leftGroup', 'Left group')
    )
  }

  const handleNewThread = (): void => {
    if (!origin || isClosed) {
      return
    }
    useAppStore.getState().createConversationThread(origin, {
      title: t('bots.groups.newThreadTab', 'New thread'),
      activate: true
    })
    onThreadActivated?.()
  }

  const handleClose = async (): Promise<void> => {
    const api = getChatClientStore().api
    if (!api || !(await confirmClose(group))) {
      return
    }
    const res = await api.closeGroup({ conversationId: group.id })
    if (!res.ok) {
      toast.error(chatErrorSentence(res.error))
      return
    }
    toast.success(t('bots.groups.closedGroup', 'Group closed'))
  }

  return (
    <div className="flex flex-col">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            role="button"
            tabIndex={0}
            data-unified-group-row={group.id}
            data-sidebar-interactive-row=""
            data-sidebar-active-row={showRowActive ? 'true' : undefined}
            aria-current={showRowActive ? 'true' : undefined}
            aria-expanded={tree.hasChildren ? tree.expanded : undefined}
            onPointerEnter={() => {
              preloadGroupChatPage()
              getChatClientStore().prefetchGroup(group.id)
            }}
            onFocus={() => {
              preloadGroupChatPage()
              getChatClientStore().prefetchGroup(group.id)
            }}
            onClick={onSelect}
            onKeyDown={(event) => {
              if (event.target instanceof Element && event.target.closest('button')) {
                return
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelect()
              }
            }}
            className={cn(
              WORKTREE_CARD_SURFACE_CLASS_NAME,
              SIDEBAR_ROW_PICTURE_COLUMN_CLASS_NAME,
              'group/row flex min-w-0 items-center py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring/50'
            )}
          >
            <BotSidebarRowPicture
              picture={
                <BotGroupMosaic
                  members={botTiles}
                  people={peopleTiles}
                  imageUrl={group.groupAvatarAsset}
                  className={SIDEBAR_ROW_PICTURE_CLASS_NAME}
                />
              }
              unreadCount={mute.mark.count}
            />
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <SidebarRowName
                    className={cn(
                      'flex-1 text-[13px] leading-snug',
                      mute.mark.count > 0
                        ? 'font-bold text-foreground'
                        : titleActive
                          ? 'font-semibold text-sidebar-foreground'
                          : isClosed
                            ? 'text-muted-foreground'
                            : 'text-foreground'
                    )}
                  >
                    {group.title}
                  </SidebarRowName>
                  {mute.muted ? <MutedIndicator /> : null}
                  {pinned ? <SidebarPinnedIndicator /> : null}
                  {mute.mark.dot ? <QuietActivityDot /> : null}
                  {isClosed ? (
                    <span
                      data-unified-group-closed-badge=""
                      className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    >
                      <Lock className="size-2.5" />
                      {t('bots.groups.closedBadge', 'Closed')}
                    </span>
                  ) : null}
                </div>
                <SidebarRowName
                  withTooltip={false}
                  className="text-xs leading-snug text-muted-foreground"
                >
                  {subtitle}
                </SidebarRowName>
              </div>
              {tree.hasChildren ? <ConversationStatusSummaryBadges counts={tree.counts} /> : null}
              {showRowActive ? <SidebarActiveDot /> : null}
              {tree.hasChildren ? (
                <ConversationExpandChevron
                  expanded={tree.expanded}
                  labelName={group.title}
                  onToggle={tree.toggleExpanded}
                />
              ) : null}
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent density="compact" className="w-48">
          {origin && !isClosed ? (
            <>
              <ContextMenuItem onSelect={handleNewThread} data-group-menu-new-thread="">
                <MessageSquarePlus className="size-3.5" />
                {t('bots.groups.newThreadMenu', 'New thread')}
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          ) : null}
          <StarMenuItem star={groupStarKey(group.id)} />
          <ContextMenuItem onSelect={() => togglePinnedGroup(group.id)}>
            {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
            {pinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')}
          </ContextMenuItem>
          <MuteMenuItem muted={mute.muted} onToggle={mute.toggle} />
          <ContextMenuItem onSelect={onManageMembers}>
            <Users className="size-3.5" />
            {t('bots.groups.manageMembersMenu', 'Manage members…')}
          </ContextMenuItem>
          {canInvite ? (
            <ContextMenuItem onSelect={() => void handleCopyInvite()}>
              <Link2 className="size-3.5" />
              {t('bots.groups.copyInviteLink', 'Copy invite link')}
            </ContextMenuItem>
          ) : null}
          {canInvite ? (
            <ContextMenuItem onSelect={() => openGroupInvites(group.id)}>
              <UserCheck className="size-3.5" />
              {t('invites.group.manageMenu', 'Invites and requests…')}
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
          {isAdmin && !isClosed ? (
            <ContextMenuItem onSelect={() => void handleClose()}>
              <Lock className="size-3.5" />
              {t('bots.groups.closeGroup', 'Close group')}
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem
            variant="destructive"
            data-group-menu-leave-or-remove=""
            onSelect={() => void handleLeave()}
          >
            {isClosed ? <Trash2 className="size-3.5" /> : <LogOut className="size-3.5" />}
            {isClosed
              ? t('bots.groups.removeFromList', 'Remove from list')
              : t('bots.groups.leaveGroup', 'Leave group')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {tree.expanded && origin ? (
        <ConversationSidebarSubtree
          items={tree.items}
          onSelectAssociatedTab={(tab) => {
            useAppStore.getState().selectConversationAssociatedTab(origin, tab.id)
          }}
          onSelectThread={(thread) => {
            useAppStore.getState().selectConversationThread(origin, thread.id)
            onThreadActivated?.()
          }}
          onRenameThread={(thread, nextTitle) => {
            useAppStore.getState().renameConversationThread(tree.originKey, thread.id, nextTitle)
          }}
          onDeleteThread={(thread) => {
            useAppStore.getState().deleteConversationThread(tree.originKey, thread.id)
          }}
          onOpenConversation={onSelect}
        />
      ) : null}
    </div>
  )
}
