import { ExternalLink, House, MessageSquare } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { openBotSession } from '../bot-session-open'
import type { BotItemChatTarget } from './bot-item-chat-target'

export function openBotItemChatTarget(bot: Bot, chat: BotItemChatTarget): void {
  if (chat.kind === 'contact-chat') {
    useAppStore.getState().openContactChat({
      accountId: chat.accountId,
      personId: chat.personId
    })
    return
  }
  if (chat.kind === 'group-chat') {
    useAppStore.getState().openGroupChat({
      accountId: chat.accountId,
      conversationId: chat.conversationId
    })
    return
  }
  if (chat.sessionId) {
    openBotSession(bot, chat.sessionId)
  }
}

export function BotItemChatLink({
  bot,
  chat,
  title
}: {
  bot: Bot
  chat: BotItemChatTarget
  title: string
}): React.JSX.Element {
  const t = useTranslate()
  const ChatIcon = chat.isHome ? House : MessageSquare
  const canOpen =
    chat.kind === 'contact-chat' || chat.kind === 'group-chat' || Boolean(chat.sessionId)
  const tooltip =
    chat.kind === 'bot-session' && chat.gone && chat.sessionId
      ? t('bots.items.chatDeletedFallback', 'Original chat was deleted. Opens Home Chat.')
      : chat.kind === 'bot-session' && chat.fallbackToHome && chat.sessionId
        ? t('bots.items.chatFallbackHome', 'Opens Home Chat.')
        : undefined
  return (
    <button
      type="button"
      disabled={!canOpen}
      title={tooltip}
      className="flex min-w-0 items-center gap-1.5 rounded-sm text-(--chat-link) hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:text-muted-foreground"
      onClick={() => openBotItemChatTarget(bot, chat)}
    >
      <ChatIcon className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{title}</span>
      {canOpen ? <ExternalLink className="size-3 shrink-0 text-muted-foreground" /> : null}
    </button>
  )
}
