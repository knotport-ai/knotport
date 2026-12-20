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

type Activity = ReturnType<typeof summarizeChatGroupActivity>

export function useChatGroupActivityLabel(activity: Activity | undefined): string {
  const t = useTranslate()
  if (!activity) {
    return ''
  }
  const { needsYou, running, unread } = activity
  return [
    needsYou ? t('bots.chats.needsYouCount', '{{count}} needs you', { count: needsYou }) : '',
    running ? t('bots.chats.runningCount', '{{count}} running', { count: running }) : '',
    unread && !needsYou && !running
      ? t('bots.chats.groupUnreadCount', '{{count}} unread', { count: unread })
      : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

export function BotChatGroupActivity({
  activity,
  label
}: {
  activity: Activity
  label: string
}): React.JSX.Element {
  const { needsYou, running } = activity
  const showRunningCount = running > 1 || (running > 0 && needsYou > 0)
  return (
    <span
      aria-hidden="true"
      title={label}
      data-bot-chat-group-activity=""
      className="inline-flex shrink-0 items-center gap-1 text-3xs text-muted-foreground tabular-nums"
    >
      {needsYou > 0 ? (
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 shrink-0 rounded-full bg-agent-question" />
          {needsYou > 1 || running > 0 ? needsYou : null}
        </span>
      ) : null}
      {running > 0 ? (
        <span className="inline-flex items-center gap-1">
          <AgentWorkingSpinner quiet />
          {showRunningCount ? running : null}
        </span>
      ) : null}
      {!needsYou && !running ? <span className="size-1.5 shrink-0 rounded-full bg-unread" /> : null}
    </span>
  )
}
