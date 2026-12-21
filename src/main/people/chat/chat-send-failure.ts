import { messageFailureReasonOf } from '../../../shared/conversations/chat-error-wire'
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-request-error'
import { recordCompletedSpan } from '../../observability/tracer'

function failureCode(error: KnotportCloudRequestError | null) {
  if (!error) {
    return 'network_error'
  }
  switch (error.errorCode ?? '') {
    case 'ATTACHED_CONVERSATION_ACCESS_REQUIRED':
      return 'attached-access-required'
    case 'BOT_HOST_MISMATCH':
      return 'bot-host-mismatch'
    case 'BOT_REPRESENTATION_CHANGED':
      return 'bot-representation-changed'
    default:
      return messageFailureReasonOf(error.statusCode, error.errorCode ?? null)
  }
}

// Never pass through server text, arbitrary error codes, request URLs or identifiers.
export function traceChatSendFailure(
  stage: 'outbox' | 'host-recovery' | 'bot-reply',
  error: unknown
): void {
  const refusal = error instanceof KnotportCloudRequestError ? error : null
  const status = refusal?.statusCode ?? 0
  recordCompletedSpan({
    name: 'people.chat.send.failed',
    durationMs: 0,
    attributes: {
      stage,
      status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
      code: failureCode(refusal),
      route: '/v2/chat/conversations/:conversationId/messages'
    }
  })
}
