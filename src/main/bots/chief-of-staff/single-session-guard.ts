import type { Bot } from '../../../shared/bot-types'
import { isBotSingleSession } from '../../../shared/bots/chief-of-staff-policy'
import { InvalidArgumentError } from '../../runtime/rpc/core'

export function assertBotAllowsMultiChat(
  bot: Pick<Bot, 'name' | 'chiefOfStaff'>,
  action: 'reset' | 'extra'
): void {
  if (!isBotSingleSession(bot)) {
    return
  }
  const detail =
    action === 'reset'
      ? `${bot.name} uses a single continuous session and cannot start a new chat.`
      : `${bot.name} uses a single continuous session and does not allow extra chats.`
  throw new InvalidArgumentError(detail)
}
