import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import { isBackgroundSharedBotSession } from '../../../../shared/bots/bot-group'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import {
  openWorkspaceHomeChat,
  startWorkspaceAgentSession
} from '@/components/bots/workspace-agent-target'
import type { MessageBatch } from './message-batch'

export type Destination = 'new' | 'home' | { chatId: string; sessionId: string }

export function canTrack(bot: Bot) {
  return (
    isLocalDesktopHost() &&
    bot.hostId === 'local' &&
    !bot.paused &&
    !bot.remoteBot &&
    !bot.shareViewer
  )
}

export function suggestedTitle(instruction: string, batch: MessageBatch) {
  const title =
    instruction.trim() ||
    batch.messages.find((m) => m.body.trim())?.body.trim() ||
    batch.messages[0]?.media?.[0]?.name ||
    batch.source
  return sliceAtCodeUnitLimit(title.replace(/\s+/g, ' '), 120)
}

export function recentChats(chats: readonly BotChatTreeChat[], query = '') {
  const term = query.trim().toLocaleLowerCase()
  return chats
    .filter(
      (c) =>
        c.origin === 'side' &&
        !c.closed &&
        !c.run &&
        !c.person &&
        !c.homeOf &&
        c.formerHomeAt === undefined &&
        !c.negotiation &&
        !!c.chatId &&
        !isBackgroundSharedBotSession(c.chatId) &&
        !isBackgroundSharedBotSession(c.liveSessionId) &&
        c.title.toLocaleLowerCase().includes(term)
    )
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
}

export async function handoffSession(bot: Bot, destination: Destination) {
  if (destination === 'home') {
    return openWorkspaceHomeChat(bot)
  }
  if (isBotSingleSession(bot)) {
    throw new Error('Home chat required')
  }
  if (destination === 'new') {
    return startWorkspaceAgentSession(bot, {})
  }
  const tree = await callBotRpc<BotChatTreeRead>(bot, 'bots.chatTree', { botId: bot.id })
  const current = recentChats(tree.chats).find((c) => c.chatId === destination.chatId)
  if (!current || (current.liveSessionId ?? current.chatId) !== destination.sessionId) {
    throw new Error('Chat no longer available')
  }
  return destination.sessionId
}
