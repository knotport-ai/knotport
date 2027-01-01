import { useMessageCounts } from '@/attention/unread/message-counts'
import { QuietActivityDot } from '@/attention/unread/QuietActivityDot'
import React, { useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { MessageSquarePlus, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { createAgentStatusEpochSelector } from '@/lib/agent-status/evidence/agent-status-epoch-selector'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { openBotGroup, startBotGroupThread } from '@/lib/bot-group-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotAvatar } from './BotAvatar'
import { botRowLineAge, BotHoverLatestLine, BotRowLineView } from './BotRowActivityLine'
import type { BotRowLine } from './bot-row-activity-line'
import { botGroupStatus } from '../../../../shared/bots/bot-group-status'
import { botGroupRowLine } from '../../../../shared/bots/bot-sidebar-entries'
import { BotSidebarRow } from './BotSidebarRow'
import { BotRowFoldToggle, type BotRowFold } from './BotRow'
import { botErrorMessage } from './bot-presentation'
import { BotGroupMosaic } from './BotGroupMosaic'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { roomStarKey } from '@/components/sidebar/pages/sidebar-star-keys'
import { isLegacyBotGroupPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { SIDEBAR_ROW_PICTURE_CLASS_NAME } from '@/components/sidebar/sidebar-row-picture'

const createBotGroupStatusSelector = () =>
  createAgentStatusEpochSelector((state: AppState, group: Pick<BotGroup, 'members' | 'threads'>) =>
    botGroupStatus(group, state.agentStatusByPaneKey, Date.now())
  )

/** A group in the Groups section: its members' faces, then the room's newest post. */
export function BotGroupRow({
  group,
  home,
  members,
  isActive,
  hasActiveChild = false,
  onOpen,
  onManageMembers,
  onDelete,
  fold = null,
  dragHandle = false
}: {
  group: BotGroup
  home: FolderWorkspace
  /** Its members' bots, as loaded. */
  members: readonly Bot[]
  isActive: boolean
  hasActiveChild?: boolean
  onOpen: () => void
  onManageMembers: () => void
  onDelete: () => void
  /** The fold toggle for a group with threads. */
  fold?: BotRowFold | null
  dragHandle?: boolean
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const workspaceId = folderWorkspaceKey(home.id)
  const now = useNow(60_000)
  // Recompute only when agentStatusEpoch or group changes (turn/state updates and freshness ticks).
  const [selectGroupStatus] = useState(createBotGroupStatusSelector)
  const status = useAppStore((state) => selectGroupStatus(state, group))
  const line: BotRowLine = {
    kind: 'activity',
    place: null,
    ...botGroupRowLine(group, members, t('bots.groups.you', 'You'))
  }
  const newThread = (): void =>
    void startBotGroupThread(group).catch((error: unknown) => toast.error(botErrorMessage(error)))
  const pinned = useAppStore((s) => isLegacyBotGroupPinned(s.pinnedGroupIds, group))
  const togglePinnedGroup = useAppStore((s) => s.togglePinnedGroup)
  const groupKey = botSidebarEntryKey(group)
  const quiet = useMessageCounts((s) => s.dots.has(groupKey))
  const quietDot = quiet && status !== 'working' ? <QuietActivityDot /> : null
  return (
    <BotSidebarRow
      avatar={<BotGroupMosaic members={members} className={SIDEBAR_ROW_PICTURE_CLASS_NAME} />}
      name={group.name}
      workspaceId={workspaceId}
      hostId={LOCAL_EXECUTION_HOST_ID}
      status={status}
      isUnread={home.isUnread}
      isActive={isActive}
      hasActiveChild={hasActiveChild}
      expanded={fold ? !fold.folded : undefined}
      dragHandle={dragHandle}
      onOpen={() => {
        const tryOpen = (): void => {
          void openBotGroup(group)
            .then(onOpen)
            .catch(() =>
              toast.error(t('emptyState.bots.couldNotOpenGroup', 'Couldn’t open this group'), {
                action: {
                  label: t('emptyState.retry', 'Try again'),
                  onClick: tryOpen
                }
              })
            )
        }
        tryOpen()
      }}
      onRename={async (name) => {
        try {
          await callBotRpc(group, 'bots.groups.update', {
            groupId: group.id,
            revision: group.revision,
            name
          })
        } catch (error) {
          throw new Error(botErrorMessage(error))
        }
      }}
      age={botRowLineAge(line, now, intlLocale)}
      line={<BotRowLineView line={line} unread={home.isUnread} now={now} />}
      trailing={
        fold ? (
          <BotRowFoldToggle
            botName={group.name}
            fold={fold}
            working={status === 'working'}
            priority={quietDot ?? undefined}
          />
        ) : (
          quietDot
        )
      }
      hoverDetails={() => (
        <BotGroupHoverDetails
          group={group}
          members={members}
          latest={<BotHoverLatestLine line={line} now={now} />}
        />
      )}
      menuLead={
        <>
          <ContextMenuItem onSelect={newThread}>
            <MessageSquarePlus className="size-3.5" />
            {t('bots.newChat.action', 'New chat')}
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      }
      star={roomStarKey(group)}
      pin={{ pinned, onToggle: () => togglePinnedGroup(groupKey, [group.id]) }}
      menuItems={
        <ContextMenuItem onSelect={onManageMembers}>
          <Users className="size-3.5" />
          {t('bots.groups.manageMembersMenu', 'Manage members…')}
        </ContextMenuItem>
      }
      menuFooter={
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={onDelete}>
            <Trash2 className="size-3.5" />
            {t('bots.groups.deleteGroupMenu', 'Delete group…')}
          </ContextMenuItem>
        </>
      }
    />
  )
}

function BotGroupHoverDetails({
  group,
  members,
  latest
}: {
  group: BotGroup
  members: readonly Bot[]
  /** The row's second line, whole. */
  latest: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      <div className="break-words text-[13px] font-semibold leading-snug text-foreground">
        {group.name}
      </div>
      <div className="flex flex-col gap-1.5">
        {members.map((bot) => (
          <div key={bot.id} className="flex items-center gap-2 text-xs text-foreground">
            <BotAvatar bot={bot} className="size-5 rounded text-2xs" />
            <span className="min-w-0 truncate">{bot.name}</span>
          </div>
        ))}
      </div>
      {latest}
    </div>
  )
}
