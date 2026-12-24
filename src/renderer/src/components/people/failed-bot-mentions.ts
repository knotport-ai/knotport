import type { useTranslate } from '@/i18n/use-translate'
import type {
  BotId,
  MessageFailedBotView,
  MessageFailureReason,
  MessageView
} from '../../../../shared/conversations/chat-view'

type FailedBotMention = { botId: BotId; name: string; reason: MessageFailureReason }

const MENTIONED_BOT_REASONS: ReadonlySet<MessageFailureReason> = new Set([
  'bot-not-in-group',
  'bot-host-unavailable',
  'bot-not-registered',
  'bot-mention-owner-only',
  'bot-ownership-forbidden',
  'bot-unavailable'
])

/** Older servers name no bot, but a message with a single bot mention leaves no doubt. */
function refusedBots(message: MessageView): readonly MessageFailedBotView[] {
  if (message.failedBots?.length) {
    return message.failedBots
  }
  const reason = message.failureReason
  if (!reason || !MENTIONED_BOT_REASONS.has(reason)) {
    return []
  }
  const ids = new Set(
    (message.mentions ?? []).flatMap((mention) => (mention.kind === 'bot' ? [mention.botId] : []))
  )
  return ids.size === 1 ? [...ids].map((botId) => ({ botId, name: null, reason })) : []
}

/** The mentioned bots a message was refused over, under the names its sender typed. */
export function failedBotMentions(message: MessageView): FailedBotMention[] {
  return refusedBots(message).flatMap(({ botId, name, reason }) => {
    const mention = message.mentions?.find((entry) => entry.kind === 'bot' && entry.botId === botId)
    const shown = (mention?.label ?? name ?? '').trim().replace(/^[@\uff20]/, '')
    return shown ? [{ botId, name: shown, reason }] : []
  })
}

export function failedBotSentence(
  { name: bot, reason }: FailedBotMention,
  t: ReturnType<typeof useTranslate>,
  isGroup: boolean
): string {
  switch (reason) {
    case 'bot-not-in-group':
      return isGroup
        ? t('people.chat.namedBotNotInGroup', '{{bot}} is not in this group.', { bot })
        : t('people.chat.namedBotNotInDirectChat', '{{bot}} is not available in this chat.', {
            bot
          })
    case 'bot-host-unavailable':
      return t(
        'people.chat.namedBotHostUnavailable',
        '{{bot}} is unavailable. Ask its owner to check the computer that hosts it.',
        { bot }
      )
    case 'bot-not-registered':
      return t(
        'people.chat.namedBotNotRegistered',
        '{{bot}} hasn’t synced yet. Try again after it connects.',
        { bot }
      )
    case 'bot-mention-owner-only':
      return t(
        'people.chat.namedBotAskOwner',
        'Only its owner can mention {{bot}}. Ask them to share it.',
        { bot }
      )
    case 'bot-ownership-forbidden':
      return t('people.chat.namedBotOwnership', '{{bot}} belongs to another account.', { bot })
    default:
      return t('people.chat.namedBotUnavailable', '{{bot}} is unavailable.', { bot })
  }
}
