import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { callBotRpc } from '@/lib/bot-hosts'
import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import {
  consumeBotLinkItem,
  dismissBotSidebarTask,
  targetBotSidebarTask
} from '@/lib/agent-session/open/bot-link-item-target'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  isBackgroundSharedBotSession,
  isBotGroupMemberSession
} from '../../../../shared/bots/bot-group'
import { openBotChatTab } from './bot-session-open'
import { chatTreeRead } from './use-bot-chat-tree'

export async function readBotSidebarTask(bot: Bot, uid: string): Promise<BotItem> {
  const { item } = await callBotRpc<{ item?: BotItem }>(bot, 'bots.items.owner.show', {
    botId: bot.id,
    item: uid
  })
  if (!item || item.uid !== uid || item.owner.botId !== bot.id) {
    throw new Error(translate('bots.items.missing', 'That item is no longer available.'))
  }
  return item
}

export async function openBotSidebarTask(
  bot: Bot,
  chat: BotChatTreeChat,
  uid: string
): Promise<void> {
  cancelPendingBotThreadOpen()
  const intent = watchChatOpenIntent()
  try {
    const { chat: link } = await readBotSidebarTask(bot, uid)
    if (intent.moved()) {
      return
    }
    if (
      !link.id ||
      link.gone ||
      (isBackgroundSharedBotSession(link.id) && !isBotGroupMemberSession(link.id))
    ) {
      toast.info(
        translate(
          'bots.items.chat.unavailable',
          'The conversation linked to this item is unavailable.'
        )
      )
      return
    }
    const liveSessionId = link.id === chat.chatId ? chat.liveSessionId : undefined
    const target = targetBotSidebarTask(link.id, uid, liveSessionId)
    if (!(await openBotChatTab(bot, link.id, intent).catch(() => false))) {
      consumeBotLinkItem(target)
      dismissBotSidebarTask(target)
    }
  } catch {
    if (!intent.moved()) {
      toast.info(
        translate(
          'bots.items.chat.unavailable',
          'The conversation linked to this item is unavailable.'
        )
      )
    }
  } finally {
    intent.stop()
  }
}

export async function renameBotSidebarTask(
  bot: Bot,
  item: Pick<BotItem, 'uid' | 'version'>,
  title: string
): Promise<string> {
  const saved = await callBotRpc<{ title: string }>(bot, 'bots.items.owner.rename', {
    botId: bot.id,
    item: item.uid,
    title,
    expectedVersion: item.version
  })
  chatTreeRead.request({ hostId: bot.hostId, id: bot.id })
  return saved.title
}
