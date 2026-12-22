import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotId, MessageView } from '../../../../shared/conversations/chat-view'
import { useChatEndedAgentRuns } from './use-chat-agent-runs'

type BotReplyDeliveryStatusProps = {
  message: MessageView
  /** Matches the side of the message bubble the status sits under. */
  align?: 'left' | 'right'
}

export function BotReplyDeliveryStatus({ message, align = 'right' }: BotReplyDeliveryStatusProps) {
  return message.serverId && message.mentions?.some((mention) => mention.kind === 'bot') ? (
    <FailedBotReply message={message} align={align} />
  ) : null
}

function FailedBotReply({ message, align }: Required<BotReplyDeliveryStatusProps>) {
  const t = useTranslate()
  const failedRuns = useChatEndedAgentRuns(message.conversationId).filter(
    (run) =>
      run.triggerMessageId === message.serverId &&
      run.outcome === 'failed' &&
      run.replyMessageId === null
  )
  // A bot that joined in on its own was not asked to reply, so only mentioned bots are named.
  const failedBots = new Map<BotId, string>()
  for (const mention of message.mentions ?? []) {
    if (
      mention.kind === 'bot' &&
      failedRuns.some((run) => run.botId === mention.botId && !run.replyPublishFailed)
    ) {
      failedBots.set(mention.botId, mention.label?.trim() || t('bots.groups.botTag', 'Bot'))
    }
  }
  const deliveryUnconfirmed = failedRuns.some((run) => run.replyPublishFailed)
  if (!deliveryUnconfirmed && failedBots.size === 0) {
    return null
  }
  return (
    <div
      role="status"
      className={cn(
        'mt-1 text-2xs text-destructive',
        align === 'left' ? 'text-left' : 'text-right'
      )}
    >
      {deliveryUnconfirmed ? (
        <div>
          {t(
            'people.chat.botReplyDeliveryFailed',
            'Could not confirm delivery of the bot reply. If it does not appear, send the mention again to retry.'
          )}
        </div>
      ) : null}
      {[...failedBots].map(([botId, bot]) => (
        <div key={botId}>
          {t('people.chat.botRunFailed', "{{bot}} couldn't reply. Mention it again to retry.", {
            bot
          })}
        </div>
      ))}
    </div>
  )
}
