// One `update_group` row: what each of its updates says, and what the group's header says of them.
import type { BotItemNoteItem } from '../../../shared/bots/bot-item-note'
import { botItemStatusName } from '../../../shared/bots/bot-item-status-name'
import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import {
  nativeChatBotRequestOf,
  type BotStatusFacts
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import {
  botAgentUpdate,
  botItemNoteItems,
  botItemNoteSummary,
  botStatusLine
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-update'
import { nativeChatNoticeBlock } from '../../../shared/native-chat/transcript/notices/native-chat-notice'
import { formatNativeChatTurnStatusLabel } from '../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { GatewayStatusUpdate } from './gateway-status-group-types'
import type { GatewayThreadMessage } from './gateway-visible-thread'

const english = (_key: string, fallback: string): string => fallback

function requestUpdate(message: NativeChatMessage): GatewayStatusUpdate | null {
  const request = nativeChatBotRequestOf(message)
  return request
    ? {
        id: message.id,
        at: message.timestamp ?? 0,
        action: !request.messageId
          ? 'not_sent'
          : request.purpose === 'question'
            ? 'asked'
            : 'handoff',
        text: visibleBotText(botStatusLine(request.subject)),
        name: request.toBotName,
        botId: request.toBotId,
        ...(request.messageId ? {} : { outcome: 'failure' })
      }
    : null
}

function noteUpdate(message: NativeChatMessage): GatewayStatusUpdate | null {
  const note = message.botItemNote
  if (!note) {
    return null
  }
  const { created, status, text } = botItemNoteSummary(note)
  const items = botItemNoteItems(note).map((item) => ({
    ...item,
    title: visibleBotText(item.title)
  }))
  return {
    // The id of the `item_status` row that tells the same change, when it is about one item.
    id: items.length === 1 ? `${message.id}:${items[0]!.uid}` : message.id,
    at: message.timestamp ?? 0,
    action: 'status',
    status,
    ...(created ? { created: true } : {}),
    ...(items.length > 1
      ? { text: items.map((item) => item.title).join(', '), items }
      : { text: visibleBotText(text) })
  }
}

function automationUpdate(message: NativeChatMessage): GatewayStatusUpdate | null {
  const result = nativeChatNoticeBlock(message.blocks)?.automationResult
  return result
    ? {
        id: message.id,
        at: message.timestamp ?? 0,
        action: 'reported',
        text: visibleBotText(botStatusLine(result.result)),
        name: result.automationName,
        ...(result.outcome === 'finished' ? {} : { outcome: 'failure' })
      }
    : null
}

function agentUpdate(
  message: NativeChatMessage,
  facts: BotStatusFacts,
  item: BotItemNoteItem | null
): GatewayStatusUpdate | null {
  const [sender] = message.from?.senders ?? []
  if (!sender) {
    return null
  }
  const { action, text, name, agent, end } = botAgentUpdate(message, facts, item?.title)
  const conversationId =
    facts.workerOf(message)?.chatSessionId ?? sender.party.knotportSessionId ?? undefined
  return {
    id: message.id,
    at: message.timestamp ?? 0,
    action,
    text: visibleBotText(text),
    ...(agent ? { agent } : {}),
    ...(name ? { name } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(end
      ? {
          ...end,
          durationText: formatNativeChatTurnStatusLabel({
            workedSeconds: Math.floor(end.durationMs / 1000),
            elapsedSeconds: 0,
            verdict: end.outcome
          })
        }
      : {})
  }
}

/** What one message says as an update; null when it is none a group tells. */
export function gatewayStatusUpdateOf(
  message: NativeChatMessage,
  facts: BotStatusFacts,
  item: BotItemNoteItem | null
): GatewayStatusUpdate | null {
  return (
    noteUpdate(message) ??
    requestUpdate(message) ??
    agentUpdate(message, facts, item) ??
    automationUpdate(message)
  )
}

/** The group row of these messages' updates; none when nothing in them is one. */
export function gatewayStatusGroupRow(
  messages: readonly NativeChatMessage[],
  item: BotItemNoteItem | null,
  facts: BotStatusFacts
): GatewayThreadMessage[] {
  const updates = messages.flatMap((message) => gatewayStatusUpdateOf(message, facts, item) ?? [])
  const [first] = updates
  if (!first) {
    return []
  }
  const ended = updates.findLast((update) => update.durationMs !== undefined)
  const reported = messages.findLast((message) => facts.workerOf(message)?.summary)
  const summary =
    reported &&
    visibleBotText(botStatusLine(facts.workerOf(reported)?.summary ?? '', item?.title ?? null))
  const title = item && visibleBotText(item.title)
  const count = updates.length > 1 ? `${updates.length} updates` : ''
  return [
    {
      id: `updates:${first.id}`,
      role: 'assistant',
      kind: 'update_group',
      // A released iPhone can't read a chat with a fold it doesn't know; it leaves out the unknown kind.
      fold: 'item',
      at: first.at,
      text:
        [title, item && botItemStatusName(item.status, english), count]
          .filter(Boolean)
          .join(' · ') || first.text,
      ...(item
        ? {
            itemUID: item.uid,
            itemNumber: item.number,
            itemStatus: item.status,
            itemTitle: title ?? ''
          }
        : {}),
      ...(summary ? { workerSummary: summary } : {}),
      ...(ended
        ? {
            outcome: ended.outcome,
            durationMs: ended.durationMs,
            durationText: ended.durationText
          }
        : {}),
      updates
    }
  ]
}
