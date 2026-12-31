// One background update as a phone's row says it, whichever kind of card the chat tells it with. The
// words are only what a phone may show: a name and one cleaned line, never what a memory or a run holds.
import type { BotItemNoteItem } from '../../../shared/bots/bot-item-note'
import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import {
  nativeChatBotCardOf,
  nativeChatBotMessageCardOf
} from '../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import type { BotStatusFacts } from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import { botStatusLine } from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-update'
import { nativeChatNoticeBlock } from '../../../shared/native-chat/transcript/notices/native-chat-notice'
import type { GatewayPresentedUpdate } from './gateway-presentation-types'
import { gatewayStatusUpdateOf } from './gateway-status-group-row'

type Told = Pick<GatewayPresentedUpdate, 'action' | 'text' | 'event' | 'name' | 'outcome'>

function toldByCard(message: NativeChatMessage): Told | null {
  if (message.automationRunNotStarted) {
    return {
      action: 'not_sent',
      event: 'automation_not_started',
      text: "Couldn't start",
      name: message.automationRunNotStarted.run.automation.name,
      outcome: 'failure'
    }
  }
  if (message.automationRun) {
    return {
      action: 'started',
      event: 'automation_ran',
      text: 'Ran',
      name: message.automationRun.automation.name
    }
  }
  if (message.automationSaved) {
    const created = message.automationSaved.change === 'created'
    return {
      action: 'reported',
      event: created ? 'automation_created' : 'automation_updated',
      text: created ? 'Automation created' : 'Automation updated',
      name: message.automationSaved.automation.name
    }
  }
  if (message.waitEnded) {
    return {
      action: 'reported',
      event: 'wait_ended',
      text: 'Wait over',
      name: message.waitEnded.automation.name
    }
  }
  const notice = nativeChatNoticeBlock(message.blocks)
  const card = nativeChatBotMessageCardOf(message) ?? (notice && nativeChatBotCardOf(notice))
  if (card?.kind === 'toolAdded') {
    return {
      action: 'reported',
      event: 'tool_added',
      text: 'Tool added',
      name: card.value.tool.name
    }
  }
  return card?.kind === 'memoryUpdated'
    ? { action: 'reported', event: 'memory_updated', text: 'Memory updated' }
    : null
}

/** Null when the message is no update a phone can be told. */
export function gatewayPresentedUpdate(
  message: NativeChatMessage,
  facts: BotStatusFacts,
  item: BotItemNoteItem | null
): GatewayPresentedUpdate | null {
  const told = gatewayStatusUpdateOf(message, facts, item)
  if (told) {
    const said = facts.endsWorker(message) ? facts.workerOf(message)?.summary : undefined
    const workerSummary = said && visibleBotText(botStatusLine(said, item?.title ?? null))
    return { ...told, ...(workerSummary ? { workerSummary } : {}) }
  }
  const card = toldByCard(message)
  return card
    ? {
        id: message.id,
        at: message.timestamp ?? 0,
        ...card,
        ...(card.name === undefined ? {} : { name: visibleBotText(card.name) })
      }
    : null
}
