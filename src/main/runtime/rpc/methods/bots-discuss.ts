// `bots.discuss`: opens a bounded discussion between the calling Bot and another person's Bot. It is one
// delegation that carries a discussion; the owner's consent and private brief stay on this computer.
import type { ChatError } from '../../../../shared/conversations/chat-view'
import type { DiscussionErrorCode } from '../../../../shared/conversations/discussion-error-codes'
import { BotDiscussParams } from '../../../../shared/rpc-contract/bots-delegate-params'
import { resolveDesktopBotDisplayName } from '../../../bots/shared-groups/desktop-shared-group-bot-context'
import { createRuntimeDiscussionLedger } from '../../../bots/shared-groups/people-bot-items-port'
import { getActiveChatService } from '../../../people/chat/chat-service-slot'
import { defineMethod, InvalidArgumentError } from '../core'
import {
  PEER_CALL_PARENT_ENDED,
  peerCallParent,
  peerCallParentFields,
  recordPeerCallParent
} from './bots-peer-call-parent'
import { resolvePeerBotCall } from './bots-peer-call-target'

/** One line the owner can act on, for each reason the server gives. */
export function discussionRefusalText(code: DiscussionErrorCode, peerName: string): string {
  switch (code) {
    case 'DISCUSSION_PEER_UNSUPPORTED':
      return `${peerName} can't take part in discussions yet. Its owner needs to update Knotport on the computer that hosts it. Until then, ask it one question with \`knotport bot delegate --purpose question\`.`
    case 'DISCUSSION_ALREADY_OPEN':
      return 'These two bots already have an open discussion here.'
    case 'DISCUSSION_LIMIT':
      return 'This conversation already has as many open discussions as it can hold. End one first.'
    case 'DISCUSSION_SAME_OWNER':
      return 'Both bots are yours. Ask yours directly instead of opening a discussion.'
    case 'DISCUSSION_UNSUPPORTED_ENCRYPTION':
      return "Bots can't discuss in an end-to-end encrypted conversation."
    case 'DISCUSSION_NESTING':
      return "A discussion can't start while your bot has an unfinished handoff here. Finish that first."
    case 'DISCUSSION_REQUIRES_BOTS':
      return 'A discussion takes two bots.'
    case 'DISCUSSION_PURPOSE':
      return 'The server refused this as a discussion. Update Knotport and try again.'
    case 'DISCUSSION_PEER_UNAVAILABLE':
      return `${peerName} can't reply here right now.`
    case 'DISCUSSION_TURN_LIMIT':
      return 'This discussion reached its turn limit.'
    case 'DISCUSSION_NOT_FOUND':
      return 'That discussion no longer exists.'
    case 'DISCUSSION_NOT_STARTED':
    case 'DISCUSSION_NOT_A_TRIGGER':
      return "The discussion didn't start. Check the message in the chat for why."
    case 'SIGNOFF_POLICY_INVALID':
    case 'SIGNOFF_POLICY_BOT_NOT_OWNED':
    case 'SIGNOFF_POLICY_CONFLICT':
    case 'SIGNOFF_TIER_REQUIRES_ISOLATED_HOST':
    case 'DISCUSSION_QUESTION_NOT_FOUND':
    case 'DISCUSSION_QUESTION_ANSWERED':
    case 'DISCUSSION_OPEN_QUESTIONS':
    case 'DISCUSSION_DRAFT_CHANGED':
    case 'DISCUSSION_NOT_TAKEN_OVER':
    case 'DISCUSSION_TURN_NOT_ALLOWED':
    case 'DISCUSSION_STATE_CONFLICT':
    case 'DISCUSSION_UNSUPPORTED_TRANSITION':
      return 'The discussion changed meanwhile. Check its card in the chat.'
  }
}

function refusalOf(error: ChatError, peerName: string): Error {
  switch (error.kind) {
    case 'off':
      return new Error('Knotport Cloud chat is signed out.')
    case 'not-found':
      return new Error('Conversation or target bot was not found.')
    case 'refused':
      return new Error(
        error.parentRunEnded
          ? PEER_CALL_PARENT_ENDED
          : error.discussionReason === 'INITIATOR_VERSION_UNSUPPORTED'
            ? 'Your bot can’t take part in discussions yet. Update Knotport on the computer that runs it.'
            : error.discussionCode
              ? discussionRefusalText(error.discussionCode, peerName)
              : `Discussion refused: ${error.reason}`
      )
    case 'rate-limited':
      return new Error(`Rate limited. Retry after ${error.retryAfterSeconds}s.`)
    case 'unreachable':
      return new Error('Knotport Cloud chat is unreachable.')
  }
}

export const BOT_DISCUSS_METHOD = defineMethod({
  name: 'bots.discuss',
  permission: 'workspace',
  share: 'not-shared',
  params: BotDiscussParams,
  handler: async (params, context) => {
    const { fromBotId, toBotId, conversationId, member } = await resolvePeerBotCall(
      params,
      context,
      {
        confined: 'This chat cannot open a discussion with another bot.',
        self: 'A bot cannot discuss with itself.'
      }
    )
    const chat = getActiveChatService()
    if (!chat) {
      throw new InvalidArgumentError('Knotport Cloud chat is not connected.')
    }
    const topic = params.topic.trim()
    const parent = await peerCallParent(params, context, fromBotId)
    const res = await chat.delegations.create({
      conversationId,
      from: { kind: 'bot', bot_id: fromBotId },
      to: { kind: 'bot', bot_id: toBotId },
      purpose: 'question',
      subject: topic,
      details: '',
      discussion: {
        topic,
        ...(params.maxTurns !== undefined ? { max_turns: params.maxTurns } : {})
      },
      ...peerCallParentFields(parent)
    })
    if (!res.ok) {
      throw refusalOf(
        res.error,
        resolveDesktopBotDisplayName(chat, conversationId, toBotId) ?? 'That Bot'
      )
    }
    const { delegation } = res.value
    recordPeerCallParent(context, delegation.id, parent)
    if (!delegation.discussion) {
      // An older server keeps the question and drops the discussion, so say what really happened.
      throw new Error(
        "Knotport Cloud doesn't support discussions yet, so this was sent as a single question."
      )
    }
    if (member) {
      // Someone else asked, so the owner has agreed to nothing yet: their bot's first turn asks them.
      return { delegation }
    }
    const brief = params.brief?.trim()
    // Opening it is the owner's consent for their own side. Unrecorded, the first turn asks them instead.
    await createRuntimeDiscussionLedger(() => context.runtime)
      .add(
        { accountId: delegation.fromAccountId, conversationId },
        { delegationId: delegation.id, botId: fromBotId },
        { kind: 'consent', ...(brief ? { brief } : {}) }
      )
      .catch((error: unknown) => console.warn('[bots] could not record a discussion', error))
    return { delegation }
  }
})
