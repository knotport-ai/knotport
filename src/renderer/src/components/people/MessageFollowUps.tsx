// What a message led to, under its bubble: the discussion it started or reports on, and a bot's failed reply.
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { BotReplyDeliveryStatus } from './BotReplyDeliveryStatus'
import { DiscussionOutcomeLink } from './delegations/DiscussionOutcomeLink'
import { DiscussionTriggerStatus } from './delegations/DiscussionTriggerStatus'

export function MessageFollowUps({
  message,
  isOwn
}: {
  message: MessageView
  isOwn: boolean
}): React.JSX.Element {
  return (
    <>
      {isOwn ? (
        <DiscussionTriggerStatus message={message} />
      ) : (
        <DiscussionOutcomeLink message={message} />
      )}
      <BotReplyDeliveryStatus message={message} align={isOwn ? 'right' : 'left'} />
    </>
  )
}
