import type { Bot } from '../../../shared/bot-types'
import type { BotId, GroupBotMemberView } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'

export function isLocalOwnerMentionBot(
  botId: BotId,
  accountId: AccountId,
  bots: readonly Bot[],
  members: readonly GroupBotMemberView[]
): boolean {
  return (
    bots.some(
      (bot) => bot.id === botId && !bot.paused && (!bot.hostId || bot.hostId === 'local')
    ) && !members.some((member) => member.botId === botId && member.ownerAccountId !== accountId)
  )
}
