import { useState } from 'react'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Ellipsis,
  Folder,
  FolderOpen,
  LayoutList,
  Pencil,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTopic, ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { chatWaitingCount, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { TopicNameForm } from './BotOrganizeMenu'
import {
  editTopics,
  useBotChatArchives,
  useSidebarTopics,
  type ChatFilter
} from './use-chat-topics'
import { openBotChats } from './open-bot-chats'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import { openBotRowMenuFromKeyboard } from './BotChatRowMenu'
import { archiveBotChatGroup } from './bot-chat-archive-actions'

function TopicGroupMenuItems({
  bot,
  group,
  title,
  members,
  kind,
  groupCount,
  supportsArchive,
  offline,
  onRename,
  onMove
}: {
  bot: Bot
  group?: ChatTopic
  title: string
  members: readonly BotChatTreeChat[]
  kind: 'context' | 'dropdown'
  groupCount: number
  supportsArchive: boolean
  offline: boolean
  onRename: () => void
  onMove: (index: number) => void
}) {
  const t = useTranslate()
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const handleArchiveGroup = (): void => {
    void archiveBotChatGroup(bot, title, members, useAppStore.getState().pinnedBotChatIds)
  }
  return (
    <>
      {group ? (
        <>
          <Item onSelect={() => openBotChats(bot, group.id)}>
            <LayoutList className="size-3.5" />
            {t('bots.topics.overview', 'Topic overview')}
          </Item>
          <Separator />
        </>
      ) : null}
      {supportsArchive ? (
        <Item disabled={offline || members.length === 0} onSelect={handleArchiveGroup}>
          <Archive className="size-3.5" />
          {t('bots.topics.archiveGroup', 'Archive group')}
        </Item>
      ) : null}
      {group ? (
        <>
          <Item disabled={offline} onSelect={onRename}>
            <Pencil className="size-3.5" />
            {t('bots.topics.rename', 'Rename group')}
          </Item>
          <Item disabled={offline || group.order === 0} onSelect={() => onMove(group.order - 1)}>
            <ArrowUp className="size-3.5" />
            {t('bots.topics.up', 'Move up')}
          </Item>
          <Item
            disabled={offline || group.order === groupCount - 1}
            onSelect={() => onMove(group.order + 1)}
          >
            <ArrowDown className="size-3.5" />
            {t('bots.topics.down', 'Move down')}
          </Item>
          <Separator />
          <Item
            variant="destructive"
            disabled={offline}
            onSelect={() => void editTopics(bot, { action: 'delete', id: group.id })}
          >
            <Trash2 className="size-3.5" />
            {t('bots.topics.delete', 'Delete group and keep chats')}
          </Item>
        </>
      ) : null}
    </>
  )
}

function TopicHeading({
  bot,
  group,
  members,
  count,
  expanded,
  toggle
}: {
  bot: Bot
  group?: ChatTopic
  members: readonly BotChatTreeChat[]
  count: number
  expanded: boolean
  toggle: () => void
}) {
  const t = useTranslate()
  const { data } = useSidebarTopics()
  const supportsArchive = useBotChatArchives(bot) !== null
  const offline = useBotHostOffline(bot.hostId)
  const [rename, setRename] = useState(false)
  const title = group?.name ?? t('bots.topics.ungrouped', 'Ungrouped')
  const Icon = expanded ? FolderOpen : Folder
  const hasMenu = Boolean(group) || supportsArchive
  function move(index: number) {
    if (!group) {
      return
    }
    const ids = data.groups.map((g) => g.id)
    ids.splice(group.order, 1)
    ids.splice(index, 0, group.id)
    void editTopics(bot, { action: 'reorder', ids })
  }
  if (rename && group) {
    return (
      <div className="mt-1 min-w-0 pr-0.5 pl-1">
        <TopicNameForm
          bot={bot}
          id={group.id}
          initial={group.name}
          close={() => setRename(false)}
        />
      </div>
    )
  }
  const menuProps = {
    bot,
    group,
    title,
    members,
    groupCount: data.groups.length,
    supportsArchive,
    offline,
    onRename: () => setRename(true),
    onMove: move
  }
  // One row, one hover pill and one press: anywhere on it folds or unfolds the folder, as the History
  // row does; right-click or its ⋯ opens the group menu. Its icon, chevron and ⋯ sit in the chat rows' columns.
  const headingRow = (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      aria-label={`${title} · ${count}`}
      aria-keyshortcuts={hasMenu ? 'Shift+F10' : undefined}
      data-bot-topic-row={group?.id ?? ''}
      data-sidebar-interactive-row=""
      className="group/bot-topic mt-1 flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-0.5 pl-1 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={(event) => {
        // A double-click folds once rather than folding and unfolding again.
        if (event.detail <= 1) {
          toggle()
        }
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) {
          return
        }
        if (hasMenu && openBotRowMenuFromKeyboard(event)) {
          return
        }
        if (event.key !== 'Enter' && event.key !== ' ') {
          return
        }
        event.preventDefault()
        if (!event.repeat) {
          toggle()
        }
      }}
    >
      <Icon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate leading-6 font-medium">{title}</span>
      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{count}</span>
      <span className="flex-1" />
      {/* The ⋯ shows on hover, focus or while open, over a slot as wide as a chat row's time. */}
      <span className="relative flex shrink-0 items-center gap-1">
        <span aria-hidden="true" className="min-w-6" />
        {hasMenu ? (
          <span className="absolute top-1/2 right-5 -translate-y-1/2 opacity-0 group-hover/bot-topic:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost-on-accent"
                  aria-label={t('bots.topics.actions', 'Group actions for {{name}}', {
                    name: title
                  })}
                  className="relative"
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              {/* React bubbles portal events to the row, which would fold it on a menu pick. */}
              <DropdownMenuContent
                density="sidebar"
                align="end"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <TopicGroupMenuItems {...menuProps} kind="dropdown" />
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        ) : null}
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
        >
          <ChevronDown className={cn('size-3.5', !expanded && '-rotate-90')} />
        </span>
      </span>
    </div>
  )
  if (!hasMenu) {
    return headingRow
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{headingRow}</ContextMenuTrigger>
      <ContextMenuContent
        density="sidebar"
        className="max-w-64"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <TopicGroupMenuItems {...menuProps} kind="context" />
      </ContextMenuContent>
    </ContextMenu>
  )
}

export function matchesFilter(chat: BotChatTreeChat, filter: ChatFilter, pins: readonly string[]) {
  if (chat.origin === 'home' || filter === 'all') {
    return true
  }
  if (filter === 'pinned') {
    return isBotChatPinned(pins, chat)
  }
  if (filter === 'unread') {
    return chat.unread || chat.unseen
  }
  return (
    chat.live === 'needs-you' ||
    chatWaitingCount(chat) > 0 ||
    chat.tasks?.some((task) => task.state.kind === 'needs-you') ||
    Boolean(chat.requests?.length)
  )
}

type View = { chat: BotChatTreeChat }
export function topicRows<V extends View>(
  bot: Bot,
  views: V[],
  row: (v: V) => React.JSX.Element,
  data: ChatTopics,
  extras: React.JSX.Element[],
  revealId: string | undefined,
  ungroupedClosed: boolean,
  toggle: () => void
) {
  const buckets = new Map<string | null, V[]>()
  const other = views.filter((v) => !isOrdinaryBotChat(v.chat))
  for (const v of views) {
    if (!isOrdinaryBotChat(v.chat)) {
      continue
    }
    const key = data.assignments[v.chat.chatId]?.groupId ?? null
    const bucket = buckets.get(key) ?? []
    bucket.push(v)
    buckets.set(key, bucket)
  }
  const order = (v: V) => data.assignments[v.chat.chatId]?.order ?? Number.MAX_SAFE_INTEGER
  const rows = [...data.groups, undefined].flatMap((group) => {
    const id = group?.id ?? null
    const members = buckets.get(id) ?? []
    if (!members.length && !group) {
      return []
    }
    const expanded =
      !(group?.collapsed ?? ungroupedClosed) || members.some((v) => v.chat.chatId === revealId)
    // Folds what shows open and opens what shows folded: the write carries the state to go to.
    const onToggle = group
      ? () => void editTopics(bot, { action: 'collapse', id: group.id, collapsed: expanded })
      : toggle
    return [
      <TopicHeading
        key={JSON.stringify(['topic', id])}
        bot={bot}
        group={group}
        members={members.map((v) => v.chat)}
        count={members.length}
        expanded={expanded}
        toggle={onToggle}
      />,
      ...(expanded
        ? members
            .sort((a, b) => order(a) - order(b))
            .map((v) => (
              <div key={v.chat.chatId} className={cn('min-w-0', BOT_TREE_STEP_CLASS)}>
                {row(v)}
              </div>
            ))
        : [])
    ]
  })
  return botSidebarRowsBySide(
    other.filter((v) => v.chat.origin === 'home'),
    row,
    [
      ...rows,
      ...botSidebarRowsBySide(
        other.filter((v) => v.chat.origin !== 'home'),
        row,
        extras
      )
    ]
  )
}
