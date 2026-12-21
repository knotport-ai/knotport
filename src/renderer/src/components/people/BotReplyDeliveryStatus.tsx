import { useTranslate } from '@/i18n/use-translate'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { useChatEndedAgentRuns } from './use-chat-agent-runs'

export function BotReplyDeliveryStatus({ message }: { message: MessageView }) {
  return message.serverId && message.mentions?.some((mention) => mention.kind === 'bot') ? (
    <FailedBotReply message={message} />
  ) : null
}

function FailedBotReply({ message }: { message: MessageView }) {
  const t = useTranslate()
  const ended = useChatEndedAgentRuns(message.conversationId)
  if (!ended.some((run) => run.triggerMessageId === message.serverId && run.replyPublishFailed)) {
    return null
  }
  return (
    <div role="status" className="mt-1 text-right text-2xs text-destructive">
      {t(
        'people.chat.botReplyDeliveryFailed',
        'Could not confirm delivery of the bot reply. If it does not appear, send the mention again to retry.'
      )}
    </div>
  )
}
