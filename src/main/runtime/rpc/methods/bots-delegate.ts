// `bots.delegate`: submits a `bot -> bot` delegation in a shared DM or Group on behalf of a
// verified calling Bot session (from Home Chat, topic chat, shared DM, or Group).
import { DelegationIdSchema } from '../../../../shared/conversations/chat-view'
import { BotDelegateParams } from '../../../../shared/rpc-contract/bots-delegate-params'
import { getActiveChatService } from '../../../people/chat/chat-service-slot'
import { defineMethod, InvalidArgumentError } from '../core'
import {
  PEER_CALL_PARENT_ENDED,
  peerCallParent,
  peerCallParentFields,
  recordPeerCallParent
} from './bots-peer-call-parent'
import { resolvePeerBotCall } from './bots-peer-call-target'

export const BOT_DELEGATE_METHOD = defineMethod({
  name: 'bots.delegate',
  permission: 'workspace',
  share: 'not-shared',
  params: BotDelegateParams,
  handler: async (params, context) => {
    const { fromBotId, toBotId, conversationId, member } = await resolvePeerBotCall(
      params,
      context,
      {
        confined: 'This chat cannot hand work to another bot.',
        self: 'A bot cannot delegate to itself.'
      }
    )
    if (member && params.parentDelegationId?.trim()) {
      throw new InvalidArgumentError('This chat has no delegation to continue.')
    }

    let parentDelegationId: ReturnType<typeof DelegationIdSchema.parse> | undefined
    if (params.parentDelegationId?.trim()) {
      const parsedParent = DelegationIdSchema.safeParse(params.parentDelegationId.trim())
      if (!parsedParent.success) {
        throw new InvalidArgumentError('Invalid parent delegation id.')
      }
      parentDelegationId = parsedParent.data
    }

    const chat = getActiveChatService()
    if (!chat) {
      throw new InvalidArgumentError('Knotport Cloud chat is not connected.')
    }

    const parent = await peerCallParent(params, context, fromBotId)
    const res = await chat.delegations.create({
      conversationId,
      from: { kind: 'bot', bot_id: fromBotId },
      to: { kind: 'bot', bot_id: toBotId },
      purpose: params.purpose ?? 'handoff',
      subject: params.subject.trim(),
      details: [
        // The server names the sending bot's owner as the asker, so the host says who really asked.
        ...(member ? [`(Asked by ${member.askedBy}, not by this bot's owner.)`] : []),
        ...(params.brief?.trim() ? [params.brief.trim()] : [])
      ].join('\n\n'),
      ...(parentDelegationId ? { parentDelegationId } : {}),
      ...peerCallParentFields(parent)
    })
    if (!res.ok) {
      switch (res.error.kind) {
        case 'off':
          throw new Error('Knotport Cloud chat is signed out.')
        case 'not-found':
          throw new Error('Conversation or target bot was not found.')
        case 'refused':
          throw new Error(
            res.error.parentRunEnded
              ? PEER_CALL_PARENT_ENDED
              : `Delegation refused: ${res.error.reason}`
          )
        case 'rate-limited':
          throw new Error(`Rate limited. Retry after ${res.error.retryAfterSeconds}s.`)
        case 'unreachable':
          throw new Error('Knotport Cloud chat is unreachable.')
      }
    }
    recordPeerCallParent(context, res.value.delegation.id, parent)
    return {
      delegation: res.value.delegation,
      ...(res.value.runId ? { runId: res.value.runId } : {})
    }
  }
})
