import { useState } from 'react'
import { ChevronDown, ChevronRight, Ellipsis, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTopic, ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { chatWaitingCount, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { TopicNameForm } from './BotOrganizeMenu'
import { editTopics, useSidebarTopics, type ChatFilter } from './use-chat-topics'
import { openBotChats } from './open-bot-chats'
import { botSidebarRowsBySide } from './BotSidebarNegotiations'

function TopicHeading({
  bot,
  group,
  count,
  expanded,
  toggle
}: {
  bot: Bot
  group?: ChatTopic
  count: number
  expanded: boolean
  toggle: () => void
}) {
  const t = useTranslate()
  const { data } = useSidebarTopics()
  const [rename, setRename] = useState(false)
  const title = group?.name ?? t('bots.topics.ungrouped', 'Ungrouped')
  const Chevron = expanded ? ChevronDown : ChevronRight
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
      <TopicNameForm bot={bot} id={group.id} initial={group.name} close={() => setRename(false)} />
    )
  }
  return (
    <div className="mt-1 flex h-6 min-w-0 items-center gap-1 pr-1 text-xs">
      <Button
        variant="ghost"
        size="icon-xs"
        className="size-4"
        aria-expanded={expanded}
        aria-label={title}
        onClick={toggle}
      >
        <Chevron className="size-3" />
      </Button>
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded py-1 text-left font-medium hover:bg-foreground/5"
        onClick={() => (group ? openBotChats(bot, group.id) : toggle())}
      >
        <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{title}</span>
        <span className="text-2xs font-normal text-muted-foreground">{count}</span>
      </button>
      {group ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={t('bots.topics.actions', 'Group actions for {{name}}', { name: title })}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent density="sidebar" align="end">
            <DropdownMenuItem onSelect={() => setRename(true)}>
              {t('bots.topics.rename', 'Rename group')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={group.order === 0} onSelect={() => move(group.order - 1)}>
              {t('bots.topics.up', 'Move up')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={group.order === data.groups.length - 1}
              onSelect={() => move(group.order + 1)}
            >
              {t('bots.topics.down', 'Move down')}
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => void editTopics(bot, { action: 'delete', id: group.id })}
            >
              {t('bots.topics.delete', 'Delete group and keep chats')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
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
    const onToggle = group
      ? () => void editTopics(bot, { action: 'collapse', id: group.id, collapsed: !expanded })
      : toggle
    return [
      <TopicHeading
        key={JSON.stringify(['topic', id])}
        bot={bot}
        group={group}
        count={members.length}
        expanded={expanded}
        toggle={onToggle}
      />,
      ...(expanded
        ? members
            .sort((a, b) => order(a) - order(b))
            .map((v) => (
              <div key={v.chat.chatId} className="min-w-0 pl-4">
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
