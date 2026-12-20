import { useState } from 'react'
import { ChevronDown, Ellipsis, Folder, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTopic, ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import {
  botChatGroupArchivePlan,
  botChatGroupArchiveView,
  botChatGroupPlacer
} from '../../../../shared/bots/bot-chat-group-archive'
import { TopicNameForm } from './BotOrganizeMenu'
import { editTopics, useBotChatArchives, type ChatFilter } from './use-chat-topics'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import { openBotRowMenuFromKeyboard } from './BotChatRowMenu'
import { archiveBotChatGroup } from './bot-chat-group-archive-actions'
import { TopicGroupMenuItems, type TopicPosition } from './BotTopicGroupMenu'

import {
  BotChatGroupActivity,
  chatNeedsYou,
  summarizeChatGroupActivity,
  useChatGroupActivityLabel
} from './BotChatGroupActivity'

const IDLE_TRAIL_SWAP =
  'group-hover/bot-topic:w-0 group-hover/bot-topic:overflow-hidden group-hover/bot-topic:opacity-0 group-hover/bot-topic:pointer-events-none group-has-[[data-topic-actions]:focus-within]/topic-end:w-0 group-has-[[data-topic-actions]:focus-within]/topic-end:overflow-hidden group-has-[[data-topic-actions]:focus-within]/topic-end:opacity-0 group-has-[[data-state=open]]/topic-end:w-0 group-has-[[data-state=open]]/topic-end:overflow-hidden group-has-[[data-state=open]]/topic-end:opacity-0'

const HOVER_ACTIONS_SWAP =
  'inline-flex w-0 overflow-hidden opacity-0 pointer-events-none group-hover/bot-topic:w-auto group-hover/bot-topic:overflow-visible group-hover/bot-topic:opacity-100 group-hover/bot-topic:pointer-events-auto focus-within:w-auto focus-within:overflow-visible focus-within:opacity-100 focus-within:pointer-events-auto has-[[data-state=open]]:w-auto has-[[data-state=open]]:overflow-visible has-[[data-state=open]]:opacity-100 has-[[data-state=open]]:pointer-events-auto'

function TopicHeading({
  bot,
  group,
  position,
  count,
  activity,
  groupArchive,
  expanded,
  toggle,
  onArchive,
  onMove
}: {
  bot: Bot
  group?: ChatTopic
  position: TopicPosition
  count: number
  activity?: ReturnType<typeof summarizeChatGroupActivity>
  /** Whether the host archives groups themselves; an older one only archives chats. */
  groupArchive: boolean
  expanded: boolean
  toggle: () => void
  onArchive: (title: string) => void
  onMove: (delta: -1 | 1) => void
}) {
  const t = useTranslate()
  const supportsArchive = useBotChatArchives(bot) !== null
  const offline = useBotHostOffline(bot.hostId)
  const [rename, setRename] = useState(false)
  const title = group?.name ?? t('bots.topics.ungrouped', 'Ungrouped')
  const activityLabel = useChatGroupActivityLabel(activity)
  const Icon = expanded ? FolderOpen : Folder
  const hasMenu = Boolean(group) || supportsArchive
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
    position,
    // A named group archives itself even when empty; Ungrouped and an older host need chats.
    canArchive: supportsArchive ? (Boolean(group) && groupArchive) || count > 0 : null,
    offline,
    onArchive: () => onArchive(title),
    onRename: () => setRename(true),
    onMove
  }
  // One row, one hover pill and one press: anywhere on it folds or unfolds the folder, as the History
  // row does; right-click or its ⋯ opens the group menu. Its icon, chevron and ⋯ sit in the chat rows' columns.
  const headingRow = (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      aria-label={[title, count, activityLabel].filter((value) => value !== '').join(' · ')}
      title={activityLabel || undefined}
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
      <span className="group/topic-end flex shrink-0 items-center">
        {activity && activityLabel ? (
          <span className={cn('flex items-center', hasMenu && IDLE_TRAIL_SWAP)}>
            <BotChatGroupActivity activity={activity} label={activityLabel} />
          </span>
        ) : null}
        {hasMenu ? (
          <span data-topic-actions="" className={HOVER_ACTIONS_SWAP}>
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
          className="ml-1 flex size-4 shrink-0 items-center justify-center text-muted-foreground"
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
  return chatNeedsYou(chat)
}

/** Everything Archive group weighs beyond the rows on screen: every chat of the bot (the ones moved
 *  to History for inactivity too) and the ones the sidebar lists, which decide whether an archived
 *  group is back. Without it, the rows given stand for both. */
export type TopicArchiveScope = {
  chats: readonly BotChatTreeChat[]
  listed: ReadonlySet<string>
}

/** Moves a group one place among the groups the sidebar shows, past any archived one between. */
function reorderVisible(groups: readonly ChatTopic[], hidden: ReadonlySet<string>) {
  return (group: ChatTopic, delta: -1 | 1): string[] | null => {
    const visible = groups.filter((g) => !hidden.has(g.id))
    const neighbor = visible[visible.findIndex((g) => g.id === group.id) + delta]
    if (!neighbor) {
      return null
    }
    const ids = groups.map((g) => g.id)
    const to = ids.indexOf(neighbor.id)
    ids.splice(ids.indexOf(group.id), 1)
    ids.splice(to, 0, group.id)
    return ids
  }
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
  toggle: () => void,
  scope?: TopicArchiveScope,
  setGroupCollapsed: (id: string, collapsed: boolean) => void = (id, collapsed) =>
    void editTopics(bot, { action: 'collapse', id, collapsed })
) {
  const listed = scope?.listed ?? new Set(views.map((v) => v.chat.chatId))
  // An archived group leaves the sidebar; its pinned or busy chats list under Ungrouped meanwhile.
  const { archived } = botChatGroupArchiveView(data, listed)
  const place = botChatGroupPlacer(data, archived)
  const shown = data.groups.filter((group) => !archived.has(group.id))
  const reorder = reorderVisible(data.groups, archived)
  const buckets = new Map<string | null, V[]>()
  const other = views.filter((v) => !isOrdinaryBotChat(v.chat))
  for (const v of views) {
    if (!isOrdinaryBotChat(v.chat)) {
      continue
    }
    const key = place(v.chat.chatId)
    const bucket = buckets.get(key) ?? []
    bucket.push(v)
    buckets.set(key, bucket)
  }
  const archiveGroup = (group: ChatTopic | undefined, title: string): void => {
    const pins = useAppStore.getState().pinnedBotChatIds
    const plan = botChatGroupArchivePlan({
      groupId: group?.id ?? null,
      topics: data,
      archived,
      chats: scope?.chats ?? views.map((v) => v.chat),
      listed,
      pinned: (chat) => isBotChatPinned(pins, chat)
    })
    void archiveBotChatGroup({ bot, group, title, plan, groupArchive: data.groupArchive === true })
  }
  const order = (v: V) => data.assignments[v.chat.chatId]?.order ?? Number.MAX_SAFE_INTEGER
  const rows = [...shown, undefined].flatMap((group, index) => {
    const id = group?.id ?? null
    const members = buckets.get(id) ?? []
    if (!members.length && !group) {
      return []
    }
    const expanded =
      !(group?.collapsed ?? ungroupedClosed) || members.some((v) => v.chat.chatId === revealId)
    // Folds what shows open and opens what shows folded: the write carries the state to go to.
    const onToggle = group ? () => setGroupCollapsed(group.id, expanded) : toggle
    return [
      <TopicHeading
        key={JSON.stringify(['topic', id])}
        bot={bot}
        group={group}
        position={{ index, count: shown.length }}
        count={members.length}
        activity={expanded ? undefined : summarizeChatGroupActivity(members)}
        groupArchive={data.groupArchive === true}
        expanded={expanded}
        toggle={onToggle}
        onArchive={(title) => archiveGroup(group, title)}
        onMove={(delta) => {
          const ids = group ? reorder(group, delta) : null
          if (ids) {
            void editTopics(bot, { action: 'reorder', ids })
          }
        }}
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
