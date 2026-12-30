import { ArrowLeft, FileText, MessageSquare, CircleHelp, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import type { ChatTopic, ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { openWorkspaceChatRow } from './bot-session-open'
import { useHistoryTarget } from './open-bot-chats'

export function topicContents(chats: BotChatTreeChat[], data: ChatTopics, id: string) {
  const members = chats.filter(
    (c) => !c.closed && isOrdinaryBotChat(c) && data.assignments[c.chatId]?.groupId === id
  )
  const pending = members.flatMap((chat) => {
    const titles = [
      ...(chat.tasks ?? []).map((task) =>
        task.state.kind === 'needs-you' && task.state.prompt ? task.state.prompt : task.title
      ),
      ...(chat.requests ?? []).map((request) => request.subject),
      ...chat.running.filter((w) => w.state === 'needs-you').map((w) => w.title)
    ]
    if (!titles.length && chat.live === 'needs-you') {
      titles.push(chat.preview || chat.title)
    }
    return titles.map((title) => ({ chat, title }))
  })
  const files = members.flatMap((chat) =>
    chat.finished.flatMap((worker) => {
      if (worker.state !== 'done' || worker.stopped) {
        return []
      }
      const names = worker.files?.length ? worker.files : [worker.summary || worker.title]
      return names.filter(Boolean).map((title) => ({ chat, title }))
    })
  )
  return { members, pending, files }
}

export function BotTopicOverview({
  bot,
  topic,
  data,
  chats,
  workspaceId
}: {
  bot: Bot
  topic: ChatTopic
  data: ChatTopics
  chats: BotChatTreeChat[]
  workspaceId?: string
}) {
  const t = useTranslate()
  const { members, pending, files } = topicContents(chats, data, topic.id)
  const sections = [
    [t('bots.topics.pending', 'Pending items and decisions'), CircleHelp, pending],
    [t('bots.topics.files', 'Deliverables and results'), FileText, files],
    [
      t('bots.topics.members', 'Chats in this topic'),
      MessageSquare,
      members.map((chat) => ({ chat, title: chat.title }))
    ]
  ] as const
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto scroll-stable p-4">
      <Button
        variant="ghost"
        size="toolbar"
        className="-ml-2"
        onClick={() => useHistoryTarget.setState({ topic: undefined })}
      >
        <ArrowLeft />
        {t('bots.topics.history', 'History')}
      </Button>
      <div className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
        <FolderOpen className="size-4" />
        {t('bots.topics.overview', 'Topic overview')}
      </div>
      <h2 className="mt-2 text-xl font-semibold wrap-anywhere">{topic.name}</h2>
      {sections.map(([heading, Icon, entries]) => (
        <section key={heading} className="mt-6">
          <h3 className="mb-1 text-xs font-medium">
            {heading} <span className="ml-1 text-muted-foreground">{entries.length}</span>
          </h3>
          {entries.map(({ chat, title }, i) => (
            <button
              type="button"
              key={JSON.stringify([chat.chatId, title, i])}
              onClick={() => openWorkspaceChatRow(bot, chat, workspaceId)}
              className="flex w-full cursor-pointer gap-3 rounded-lg px-1 py-2.5 text-left hover:bg-foreground/5"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                <span className="line-clamp-2 text-xs font-medium wrap-anywhere">{title}</span>
                <span className="mt-1 block truncate text-2xs text-muted-foreground">
                  {title === chat.title ? chat.preview : chat.title}
                </span>
              </span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}
