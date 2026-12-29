import { useState } from 'react'
import { Folder, FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { callBotRpc } from '@/lib/bot-hosts'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { cn } from '@/lib/class-names'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import type { ChatTopic, ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { botChatUnreadReplies } from '../../../../shared/bots/bot-chat-unread-marks'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import {
  botChatGroupArchivePlan,
  botChatGroupArchiveView,
  botChatGroupPlacer
} from '../../../../shared/bots/bot-chat-group-archive'
import { TopicNameForm } from './BotOrganizeMenu'
import {
  editTopics,
  rereadChatTopics,
  useBotChatArchives,
  type ChatFilter
} from './use-chat-topics'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import { openBotRowMenuFromKeyboard } from './BotChatRowMenu'
import { archiveBotChatGroup } from './bot-chat-group-archive-actions'
import { TopicGroupMenuItems, type TopicPosition } from './BotTopicGroupMenu'
import { startAndOpenBotChat } from './bot-session-open'
import { botErrorMessage } from './bot-presentation'

import {
  chatNeedsYou,
  summarizeChatGroupActivity,
  useChatGroupActivityLabel
} from './BotChatGroupActivity'

import { BotFolderRowEnd } from './BotFolderRowEnd'

function TopicHeading({
  bot,
  group,
  position,
  count,
  activity,
  groupArchive,
  expanded,
  toggle,
  expandUngrouped,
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
  expandUngrouped?: () => void
  onArchive: (title: string) => void
  onMove: (delta: -1 | 1) => void
}) {
  const t = useTranslate()
  const supportsArchive = useBotChatArchives(bot) !== null
  const offline = useBotHostOffline(bot.hostId)
  const shared = useSharedBotHostOf(bot.hostId) !== null
  const [rename, setRename] = useState(false)
  const title = group?.name ?? t('bots.topics.ungrouped', 'Ungrouped')
  const activityLabel = useChatGroupActivityLabel(activity)
  const Icon = expanded ? FolderOpen : Folder
  const canStartChat =
    !offline && !shared && !isBotSingleSession(bot) && group?.archivedAt === undefined
  const startChat = (): void => {
    startAndOpenBotChat(
      bot,
      async () => {
        const { sessionId } = await callBotRpc<{ sessionId: string }>(
          bot,
          'bots.chats.group.start',
          {
            botId: bot.id,
            topicGroupId: group?.id ?? null
          }
        )
        rereadChatTopics(bot)
        if (!group) {
          expandUngrouped?.()
        }
        return sessionId
      },
      (error) =>
        toast.error(t('bots.newChat.action', 'New chat'), { description: botErrorMessage(error) })
    )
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
    position,
    // A named group archives itself even when empty; Ungrouped and an older host need chats.
    canArchive: supportsArchive ? (Boolean(group) && groupArchive) || count > 0 : null,
    offline,
    onNewChat: canStartChat ? startChat : null,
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
      aria-keyshortcuts="Shift+F10"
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
        if (openBotRowMenuFromKeyboard(event)) {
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
      <SidebarRowName withTooltip={activityLabel === ''} className="leading-6 font-medium">
        {title}
      </SidebarRowName>
      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{count}</span>
      <span className="flex-1" />
      <BotFolderRowEnd
        title={title}
        expanded={expanded}
        activity={activity}
        label={activityLabel}
        menu={<TopicGroupMenuItems {...menuProps} kind="dropdown" />}
      />
    </div>
  )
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
    return botChatUnreadReplies(chat) > 0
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
  folds?: {
    setGroupCollapsed?: (id: string, collapsed: boolean) => void
    expandUngrouped: () => void
  }
) {
  const setGroupCollapsed =
    folds?.setGroupCollapsed ??
    ((id, collapsed) => void editTopics(bot, { action: 'collapse', id, collapsed }))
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
        expandUngrouped={folds?.expandUngrouped}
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
