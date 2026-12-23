// The full request of a delegation. Its message in the chat carries only the subject, so the rest is
// read from the delegation itself.
import { DelegationIdSchema, type MessageView } from '../../../shared/conversations/chat-view'
import type { ChatService } from '../../people/chat/chat-service'

export type DelegatedRequest = { subject: string; details: string }

/** Answering the subject alone would look like an answer to the whole request, so the turn fails instead. */
export class DelegatedRequestUnavailableError extends Error {
  constructor() {
    super('The details of this delegated request could not be read.')
    this.name = 'DelegatedRequestUnavailableError'
  }
}

export async function readDelegatedRequest(
  chat: Pick<ChatService, 'delegations'>,
  trigger: MessageView | undefined
): Promise<DelegatedRequest | null> {
  // A discussion shares its topic and private notes in its own way.
  if (trigger?.kind !== 'delegation' || trigger.metadata?.discussion_thread_id) {
    return null
  }
  const id = DelegationIdSchema.safeParse(trigger.metadata?.delegation_id)
  if (!id.success) {
    return null
  }
  const read = await chat.delegations.get({ delegationId: id.data })
  if (!read.ok || read.value.delegation.conversationId !== trigger.conversationId) {
    throw new DelegatedRequestUnavailableError()
  }
  const { subject, details } = read.value.delegation
  return { subject, details }
}

/** The request as its owner approves it and the Bot reads it. */
export function delegatedRequestText(
  triggerText: string,
  request?: DelegatedRequest | null
): string {
  const opening = triggerText.trim() ? triggerText : (request?.subject ?? triggerText)
  const details = request?.details.trim()
  return details ? `${opening}\n\nDetails of this delegated request:\n${details}` : opening
}

/** What an owner's device signs for a delegation, so unsigned details never pass as the owner's words. */
export function signedRequestPayload(
  triggerText: string,
  request?: DelegatedRequest | null
): string {
  return request?.details.trim() ? `${request.subject}\n${request.details}` : triggerText
}
