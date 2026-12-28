// One timeline item per post, bot reply and delegation card of a bot group's room, in room order.
import {
  botGroupTurnReplyText,
  type BotGroupRemoteAsk,
  type BotGroupTurn
} from '../../../../../shared/bots/bot-group'
import { quietBotAnswer } from '../../../../../shared/bot-quiet-result'
import type { BotGroupRoomRow } from '../../../../../shared/bots/bot-group-room-order'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { TimelineItem } from '../../native-chat/viewport/timeline/timeline-item'
import { timelineDelegationDecision, timelineDelegationSearchText } from './timeline-delegation'
import { botSenderKey, personSenderKey } from './conversation-timeline-items'
import { timelineBotText, timelinePersonText, timelineTimestamp } from './timeline-preview-text'

/** A remote bot's id is unique only on its own computer. */
export const remoteBotSenderKey = (
  ask: Pick<BotGroupRemoteAsk, 'environmentId' | 'botId'>
): string => botSenderKey(`remote:${ask.environmentId}:${ask.botId}`)

export const ROOM_OWNER_SENDER_KEY = personSenderKey('owner')

/** Whether the owner wrote a post of theirs: an automation posts its runs as its owner. A run this
 *  build cannot read is dropped from its post, which still says where its words came from. */
function isWrittenByOwner(message: BotGroupRoomRow): boolean {
  return (
    message.automationRun === undefined &&
    message.automationTaint === undefined &&
    message.memorySource === undefined &&
    message.triggeredBy === undefined
  )
}

export function botGroupTimelineItems({
  messages,
  delegations = [],
  viewerAccountId = null,
  viewerName,
  personName,
  botName
}: {
  messages: readonly BotGroupRoomRow[]
  delegations?: readonly DelegationView[]
  viewerAccountId?: AccountId | null
  viewerName: string
  personName: (accountId: AccountId) => string
  botName: (botId: string) => string
}): TimelineItem[] {
  const items: TimelineItem[] = []
  const slotOf = (index: number, id: string) => ({ id, rowId: id, slotIndex: index })

  const addPost = (message: BotGroupRoomRow, index: number): void => {
    const place = {
      ...slotOf(index, message.id),
      timestamp: timelineTimestamp(message.createdAt),
      readSearchText: () => message.text,
      hasFile: Boolean(message.images?.length)
    }
    const { author } = message
    if (author.kind === 'owner') {
      const actor = message.triggeredBy?.actor?.trim()
      items.push({
        ...place,
        senderKey: actor
          ? personSenderKey(message.triggeredBy?.actorId ?? actor)
          : ROOM_OWNER_SENDER_KEY,
        senderName: actor || viewerName,
        text:
          timelinePersonText(message.automationRun?.automation.name ?? message.text) ||
          (message.images?.[0]?.name ?? ''),
        humanRequest: isWrittenByOwner(message)
      })
      return
    }
    if (message.fromItems || message.fromReports || message.requester) {
      items.push({
        ...place,
        senderKey: botSenderKey(author.id),
        senderName: author.name,
        text:
          timelineBotText(message.text) ||
          (message.requester ? `${message.requester.name} → ${author.name}` : author.name)
      })
    }
  }

  const addReply = (turn: BotGroupTurn, message: BotGroupRoomRow, index: number): void => {
    const reply = botGroupTurnReplyText(turn.reply, turn.answer) ?? ''
    const text = timelineBotText(reply)
    if (text) {
      items.push({
        ...slotOf(index, turn.operationId),
        senderKey: botSenderKey(turn.botId),
        senderName: turn.botName,
        timestamp: timelineTimestamp(message.createdAt),
        text,
        readSearchText: () => reply
      })
    }
  }

  const addAnswer = (ask: BotGroupRemoteAsk, message: BotGroupRoomRow, index: number): void => {
    if (ask.reply?.kind !== 'answer') {
      return
    }
    const { words } = quietBotAnswer(ask.reply.text, {
      botAnswer: true,
      streaming: false,
      inAutomationTurn: false,
      inActingTurn: false
    })
    const text = timelineBotText(words)
    if (text) {
      items.push({
        ...slotOf(index, ask.requestId),
        senderKey: remoteBotSenderKey(ask),
        senderName: ask.name,
        timestamp: timelineTimestamp(message.createdAt),
        text,
        readSearchText: () => words
      })
    }
  }

  messages.forEach((message, index) => {
    if (!message.detached) {
      addPost(message, index)
    }
    message.turns.forEach((turn) => addReply(turn, message, index))
    message.remoteAsks?.forEach((ask) => addAnswer(ask, message, index))
  })
  // The room draws its delegations below every message, as cards: only a search goes to them.
  for (const delegation of delegations) {
    const { fromBotId, fromAccountId } = delegation
    const byBot = delegation.fromKind === 'bot' && fromBotId !== null
    items.push({
      ...slotOf(messages.length, delegation.id),
      senderKey: byBot ? botSenderKey(fromBotId) : personSenderKey(fromAccountId),
      senderName: byBot ? botName(fromBotId) : personName(fromAccountId),
      timestamp: timelineTimestamp(delegation.createdAt),
      text: timelinePersonText(delegation.subject),
      readSearchText: () => timelineDelegationSearchText(delegation),
      decision: timelineDelegationDecision(delegation, viewerAccountId)
    })
  }
  return items
}
