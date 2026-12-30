// The owner's comment on a bot's item, which may be a yes to what the item asks.
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import type { BotItemCommentSkill } from '../../../../../shared/bots/bot-items'
import { sayYes } from '../bot-beside-confirmations'

/** `images`: chat-attachment paths on the bot's host; files ride in `text` as `@path`. `requestId`:
 *  this comment's id, so a resend returns the comment already made; only for a host that takes it. */
export function commentOnBotItem(
  bot: BotRef,
  uid: string,
  text: string,
  images: readonly string[] = [],
  requestId?: string,
  questionId?: string,
  plain = false,
  skills: readonly BotItemCommentSkill[] = [],
  skipped: readonly number[] = [],
  questionLine?: number
): Promise<unknown> {
  return sayYes([uid], (confirm) =>
    callBotRpc(bot, 'bots.items.owner.comment', {
      botId: bot.id,
      item: uid,
      text,
      // An older host refuses these fields, so a comment without them leaves them off.
      ...(images.length > 0 ? { images } : {}),
      ...(requestId ? { requestId } : {}),
      ...(questionId ? { questionId } : {}),
      ...(questionLine === undefined ? {} : { questionLine }),
      ...(plain ? { plain } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(skipped.length > 0 ? { skipped } : {}),
      ...confirm
    })
  )
}
