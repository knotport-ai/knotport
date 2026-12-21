import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  chatRunningCount,
  chatWaitingCount,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'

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
  count = 'multiple',
  countPosition = 'after'
}: {
  activity: BotRowActivity
  label: string
  count?: 'always' | 'multiple' | 'never'
  countPosition?: 'before' | 'after'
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
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-3xs text-muted-foreground tabular-nums',
        countPosition === 'before' && 'flex-row-reverse'
      )}
    >
      <span
        data-bot-chat-activity-glyph=""
        className="flex size-3 shrink-0 items-center justify-center"
      >
        {kind === 'needs-you' ? (
          <BotItemStatusGlyph status="needs_you" size="sidebar" />
        ) : kind === 'unread' ? (
          <span className="size-1.5 shrink-0 rounded-full bg-unread-badge" />
        ) : (
          <AgentWorkingSpinner quiet />
        )}
      </span>
      {count === 'always' || (count === 'multiple' && amount > 1) ? amount : null}
    </span>
  )
}
