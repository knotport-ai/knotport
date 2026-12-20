import { CircleHelp } from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import {
  chatRunningCount,
  chatWaitingCount,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'

export function chatNeedsYou(chat: BotChatTreeChat): boolean {
  return (
    chat.live === 'needs-you' ||
    chatWaitingCount(chat) > 0 ||
    Boolean(chat.tasks?.some((task) => task.state.kind === 'needs-you') || chat.requests?.length)
  )
}

export function summarizeChatGroupActivity(members: readonly { chat: BotChatTreeChat }[]) {
  let needsYou = 0
  let running = 0
  let unread = 0
  for (const { chat } of members) {
    needsYou += Number(chatNeedsYou(chat))
    running += Number(chat.live === 'replying' || chatRunningCount(chat) > 0)
    unread += Number(chat.unread || Boolean(chat.unseen))
  }
  return { needsYou, running, unread }
}

export type BotRowActivity = { needsYou: number; running: number; unread: number }

export function useChatGroupActivityLabel(activity: BotRowActivity | undefined): string {
  const t = useTranslate()
  if (!activity) {
    return ''
  }
  const { needsYou, running, unread } = activity
  return [
    needsYou ? t('bots.chats.needsYouCount', '{{count}} needs you', { count: needsYou }) : '',
    running ? t('bots.chats.runningCount', '{{count}} running', { count: running }) : '',
    unread ? t('bots.chats.groupUnreadCount', '{{count}} unread', { count: unread }) : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

export function BotChatGroupActivity({
  activity,
  label,
  count = 'multiple'
}: {
  activity: BotRowActivity
  label: string
  count?: 'always' | 'multiple' | 'never'
}): React.JSX.Element | null {
  const { needsYou, unread, running } = activity
  const kind = needsYou ? 'needs-you' : unread ? 'unread' : running ? 'running' : null
  if (!kind) {
    return null
  }
  const amount = needsYou || unread || running
  return (
    <span
      aria-hidden="true"
      title={label}
      data-bot-chat-group-activity={kind}
      className="inline-flex shrink-0 items-center gap-1 text-3xs text-muted-foreground tabular-nums"
    >
      {kind === 'needs-you' ? (
        <CircleHelp className="size-3 shrink-0 text-agent-question" />
      ) : kind === 'unread' ? (
        <span className="size-1.5 shrink-0 rounded-full bg-unread-badge" />
      ) : (
        <AgentWorkingSpinner quiet />
      )}
      {count === 'always' || (count === 'multiple' && amount > 1) ? amount : null}
    </span>
  )
}
