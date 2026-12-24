// A group in the Groups section: its row, folding like a bot's, with one row per room under it.
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MessagesSquare, Pencil, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { WorktreeTitleInlineRename } from '@/components/sidebar/workspace-card/identity/WorktreeTitleInlineRename'
import { SidebarRowName } from '../sidebar/SidebarRowName'
import { BotChatGroupActivity, useChatGroupActivityLabel } from './BotChatGroupActivity'
import { useTranslate } from '@/i18n/use-translate'
import { createAgentStatusEpochSelector } from '@/lib/agent-status/evidence/agent-status-epoch-selector'
import { deleteBotGroupThread, openBotGroup, renameBotGroupThread } from '@/lib/bot-group-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { botGroupStatus } from '../../../../shared/bots/bot-group-status'
import {
  botGroupSidebarRooms,
  splitBotGroupSidebarRooms,
  type BotGroupSidebarRoom
} from '../../../../shared/bots/bot-group-sidebar-rooms'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { getLineageGroupKey } from '../../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotChatStatusSlot } from './BotChatOriginIcon'
import { BotGroupRow } from './BotGroupRow'
import { BotSidebarChildRows } from './BotSidebarEntry'
import { BotSidebarOlderToggle } from './BotSidebarOlderChats'
import { useBotSidebarPaging } from './bot-sidebar-paging'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { botErrorMessage } from './bot-presentation'
import { useBotsRevealRequest, useBotsRevealSettle } from './bots-sidebar-reveal-context'

const NO_COUNTS = { permission: 0, working: 0, failed: 0 }

type RoomMark = { live: BotChatTreeChat['live']; unread: boolean }

// One pass over every room's members; recomputed only on a status epoch or a new unread record.
const createRoomMarksSelector = () =>
  createAgentStatusEpochSelector(
    (
      state: AppState,
      rooms: readonly BotGroupSidebarRoom[],
      unread: AppState['unreadAgentCompletionPanes']
    ): RoomMark[] =>
      rooms.map((room) => {
        const status = botGroupStatus(room, state.agentStatusByPaneKey, Date.now())
        return {
          live: status === 'permission' ? 'needs-you' : status === 'working' ? 'replying' : 'idle',
          unread: room.members.some((member) => Boolean(unread[chatPaneKey(member.sessionId)]))
        }
      })
  )

export function BotGroupSidebarEntry({
  group,
  home,
  members,
  isActive,
  activeRoomId,
  onOpen,
  onManageMembers,
  onDelete,
  dragHandle
}: {
  group: BotGroup
  home: FolderWorkspace
  members: readonly Bot[]
  isActive: boolean
  /** The room whose tab is in front, any group's. */
  activeRoomId: string | null
  onOpen: () => void
  onManageMembers: () => void
  onDelete: () => void
  dragHandle: boolean
}): React.JSX.Element {
  // The bot row's fold, by its home: saved with the sidebar, and what a reveal unfolds.
  const foldKey = getLineageGroupKey(folderWorkspaceKey(home.id))
  const folded = useAppStore((s) => s.collapsedGroups.has(foldKey))
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
  const rooms = useMemo(() => botGroupSidebarRooms(group), [group])
  // A group with only its main room is its row alone, as a bot with nothing under it is.
  const foldable = rooms.length > 1
  const listed = foldable && !folded
  const hasActiveVisibleRoom = listed && rooms.some((room) => room.id === activeRoomId)
  // Its rooms come with the group's record: once listed, a reveal has nothing more to wait for.
  useBotsRevealSettle(botSidebarEntryKey(group), listed || !foldable)
  return (
    <>
      <BotGroupRow
        group={group}
        home={home}
        members={members}
        isActive={isActive}
        hasActiveChild={hasActiveVisibleRoom}
        onOpen={onOpen}
        onManageMembers={onManageMembers}
        onDelete={onDelete}
        dragHandle={dragHandle}
        fold={
          foldable
            ? {
                folded,
                total: rooms.length,
                counts: NO_COUNTS,
                onToggle: () => toggleCollapsedGroup(foldKey)
              }
            : null
        }
      />
      {listed ? (
        <BotSidebarChildRows>
          <BotGroupSidebarRooms
            group={group}
            rooms={rooms}
            activeRoomId={activeRoomId}
            onOpen={onOpen}
          />
        </BotSidebarChildRows>
      ) : null}
    </>
  )
}

/** The main room, then the newest threads; older ones fold under "Show N older", as a bot's chats
 *  do, unless in front, live, unread or revealed. */
function BotGroupSidebarRooms({
  group,
  rooms,
  activeRoomId,
  onOpen
}: {
  group: BotGroup
  rooms: readonly BotGroupSidebarRoom[]
  activeRoomId: string | null
  onOpen: () => void
}): React.JSX.Element {
  const entryKey = botSidebarEntryKey(group)
  const [selectMarks] = useState(createRoomMarksSelector)
  const marks = useAppStore((s) => selectMarks(s, rooms, s.unreadAgentCompletionPanes))
  const markOf = useMemo(
    () => new Map(rooms.map((room, index) => [room.id, marks[index]!])),
    [rooms, marks]
  )
  const revealRoomId = useBotsRevealRequest(entryKey)?.target.chatId
  const { recent, older } = useMemo(
    () =>
      splitBotGroupSidebarRooms(rooms, (room) => {
        const mark = markOf.get(room.id)
        return (
          room.id === activeRoomId ||
          room.id === revealRoomId ||
          mark?.unread === true ||
          (mark !== undefined && mark.live !== 'idle')
        )
      }),
    [rooms, markOf, activeRoomId, revealRoomId]
  )
  const { showOlderChats, toggleOlderChats } = useBotSidebarPaging(entryKey)
  const listRef = useRef<HTMLDivElement>(null)
  const olderFocused = useCallback(
    () => !!listRef.current?.querySelector('[data-bot-sidebar-older-chat]:focus-within'),
    []
  )
  // The toggle leaving with focus (nothing left to fold) hands focus to the last room row.
  const toggleLeftWithFocus = useRef(false)
  const markToggleLeftWithFocus = useCallback(() => {
    toggleLeftWithFocus.current = true
  }, [])
  useLayoutEffect(() => {
    if (!toggleLeftWithFocus.current) {
      return
    }
    toggleLeftWithFocus.current = false
    if (document.activeElement === null || document.activeElement === document.body) {
      const rows = [
        ...(listRef.current?.querySelectorAll<HTMLElement>('[data-bot-sidebar-chat]') ?? [])
      ]
      rows.at(-1)?.focus()
    }
  }, [older.length])
  const roomRow = (room: BotGroupSidebarRoom, isOlder: boolean): React.JSX.Element => (
    <BotGroupRoomRow
      key={room.id}
      group={group}
      room={room}
      mark={markOf.get(room.id)!}
      active={room.id === activeRoomId}
      older={isOlder}
      onOpen={onOpen}
    />
  )
  return (
    // `contents`, so the rows stay the indented list's own flex children.
    <div ref={listRef} className="contents">
      {recent.map((room) => roomRow(room, false))}
      {older.length > 0 ? (
        <BotSidebarOlderToggle
          count={older.length}
          open={showOlderChats}
          onToggle={toggleOlderChats}
          onRemovedWithFocus={markToggleLeftWithFocus}
          olderFocused={olderFocused}
        />
      ) : null}
      {older.length > 0 && showOlderChats ? older.map((room) => roomRow(room, true)) : null}
    </div>
  )
}

/** One room, in a bot chat row's style: its glyph with the room's live mark, then its name, bold
 *  while unread or in front. Non-main threads offer Rename thread and Delete thread on right-click. */
export function BotGroupRoomRow({
  group,
  room,
  mark,
  active,
  older,
  onOpen
}: {
  group: BotGroup
  room: BotGroupSidebarRoom
  mark: RoomMark
  active: boolean
  /** Listed under "Show N older". */
  older: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [beginRename, setBeginRename] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const activity = {
    needsYou: Number(mark.live === 'needs-you'),
    // A room's finished turns are Activity's, which the Dock already counts.
    unread: 0,
    quiet: mark.unread,
    running: Number(mark.live === 'replying')
  }
  const attentionLabel = useChatGroupActivityLabel(activity)
  const skipFocusRestoreRef = useRef(false)
  const mainRoom = t('sidebar.groups.mainRoom', 'Main room')
  const kind = room.threadId ? t('sidebar.groups.thread', 'Thread') : mainRoom
  const title = room.threadId
    ? (room.title ?? t('bots.groups.newThreadTab', 'New thread'))
    : mainRoom
  const state =
    mark.live === 'replying'
      ? t('bots.chats.replyingState', 'Replying')
      : mark.live === 'needs-you'
        ? t('bots.chats.waiting', 'Waiting for you')
        : null
  // A double-click's second press and a held key's repeats open nothing more.
  const press = (event: { detail: number; repeat?: boolean }): void => {
    if (event.detail > 1 || event.repeat) {
      return
    }
    void openBotGroup(group, room.threadId)
      .then(onOpen)
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
  }
  const threadId = room.threadId
  const row = (
    <div
      role="button"
      tabIndex={0}
      data-bot-sidebar-chat={room.id}
      data-bot-sidebar-older-chat={older ? '' : undefined}
      data-sidebar-interactive-row=""
      data-sidebar-active-row={active ? 'true' : undefined}
      aria-label={[title, kind === title ? null : kind, state].filter(Boolean).join(' · ')}
      // The room whose tab is in front reads as the current row, as a bot's open chat does.
      aria-current={active ? 'true' : undefined}
      className={cn(
        'flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-2 pl-1 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        active ? 'font-semibold text-sidebar-foreground' : 'text-muted-foreground'
      )}
      onClick={press}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('input')) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          press(event)
        }
      }}
    >
      <BotChatStatusSlot
        chat={{ origin: 'side', live: mark.live }}
        active={active}
        glyph={{ icon: threadId ? MessagesSquare : Users, kind }}
      />
      {threadId ? (
        <WorktreeTitleInlineRename
          displayName={title}
          showUnreadEmphasis={mark.unread || active}
          className={cn('text-xs leading-6', active && 'text-sidebar-foreground')}
          editingClassName="flex-1"
          titleWrapper={(titleEl) => <span className="min-w-0 flex-1 truncate">{titleEl}</span>}
          titleTabIndex={null}
          onEditingChange={setRenaming}
          onRename={async (name) => {
            try {
              await renameBotGroupThread(group, threadId, name)
            } catch (error) {
              throw new Error(botErrorMessage(error))
            }
          }}
          beginEditing={beginRename}
          onBeginEditingConsumed={() => setBeginRename(false)}
        />
      ) : (
        <SidebarRowName
          className={cn(
            'min-w-0 flex-1 truncate',
            active
              ? 'font-semibold text-sidebar-foreground'
              : mark.unread
                ? 'font-semibold text-foreground'
                : 'text-foreground'
          )}
        >
          {title}
        </SidebarRowName>
      )}
      {attentionLabel && !renaming ? (
        <BotChatGroupActivity activity={activity} label={attentionLabel} />
      ) : null}
    </div>
  )
  if (!threadId) {
    return row
  }
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) {
          skipFocusRestoreRef.current = false
        }
      }}
    >
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent
        density="sidebar"
        onCloseAutoFocus={(event) => {
          if (!skipFocusRestoreRef.current) {
            return
          }
          skipFocusRestoreRef.current = false
          event.preventDefault()
        }}
      >
        <ContextMenuItem
          onSelect={() => {
            skipFocusRestoreRef.current = true
            setBeginRename(true)
          }}
        >
          <Pencil className="size-3.5" />
          {t('bots.groups.renameThreadMenu', 'Rename thread')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onSelect={() =>
            void deleteBotGroupThread(group, threadId).catch((error: unknown) =>
              toast.error(botErrorMessage(error))
            )
          }
        >
          <Trash2 className="size-3.5" />
          {t('bots.groups.deleteThreadMenu', 'Delete thread')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
