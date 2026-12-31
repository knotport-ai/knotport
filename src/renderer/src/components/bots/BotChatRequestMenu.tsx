// The row menu's "To sort": messages other bots sent the chat that its bot could not place on an item.
// Each one opens the choice of a new item or one the chat already has.
import { Inbox } from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatRequest } from '../../../../shared/bots/bot-chat-tasks'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { chatTreeRead } from './use-bot-chat-tree'

const CONTENT = 'scrollbar-sleek max-h-72 max-w-72 overflow-y-auto'

export function BotChatRequestMenu({
  bot,
  chat,
  kind,
  offline
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: 'dropdown' | 'context'
  offline: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const requests = (chat.requests ?? []).filter((request) => request.canRoute)
  if (requests.length === 0) {
    return null
  }
  const context = kind === 'context'
  const Item = context ? ContextMenuItem : DropdownMenuItem
  const Label = context ? ContextMenuLabel : DropdownMenuLabel
  const Sub = context ? ContextMenuSub : DropdownMenuSub
  const Trigger = context ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const Content = context ? ContextMenuSubContent : DropdownMenuSubContent
  // Two bots can send the same subject, so each message is named by its sender too.
  const nameOf = ({ from, purpose, subject }: ChatRequest): string =>
    [
      from.name.trim(),
      subject.trim() ||
        (purpose === 'question'
          ? t('conversations.delegation.kind.question', 'Question')
          : t('conversations.associatedTab.handoffBadge', 'Handoff'))
    ]
      .filter(Boolean)
      .join(' · ')
  const route = async (messageId: string, uid: string | null): Promise<void> => {
    try {
      await callBotRpc(bot, 'bots.items.owner.routeRequest', { botId: bot.id, messageId, uid })
      chatTreeRead.request({ hostId: bot.hostId, id: bot.id })
    } catch {
      toast.error(t('bots.activity.routeFailed', 'Could not save this request. Try again.'))
    }
  }
  return (
    <Sub>
      <Trigger disabled={offline}>
        <Inbox className="size-3.5" />
        {t('bots.activity.toSort', 'To sort ({{count}})', { count: requests.length })}
      </Trigger>
      <Content className={CONTENT}>
        {requests.map((request) => {
          const { messageId } = request
          const name = nameOf(request)
          return (
            <Sub key={messageId}>
              <Trigger
                aria-label={t('bots.activity.routeRequest', 'Choose task for {{subject}}', {
                  subject: name
                })}
              >
                <span className="truncate" title={name}>
                  {name}
                </span>
              </Trigger>
              <Content className={CONTENT}>
                <Item onSelect={() => void route(messageId, null)}>
                  {t('bots.activity.createTask', 'Create new task')}
                </Item>
                {chat.tasks?.length ? (
                  <Label>{t('bots.activity.attachTask', 'Attach to task')}</Label>
                ) : null}
                {chat.tasks?.map((task) => (
                  <Item key={task.uid} onSelect={() => void route(messageId, task.uid)}>
                    <span className="truncate">
                      {formatBotItemNumber(task.number)} {task.title}
                    </span>
                  </Item>
                ))}
              </Content>
            </Sub>
          )
        })}
      </Content>
    </Sub>
  )
}
