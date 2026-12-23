// What an `update_group` row of a chat read by a phone holds beside the fields every row has.
import type { AgentTurnOutcome } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import type { BotItemNoteItem } from '../../../shared/bots/bot-item-note'
import type { BotItemStatus } from '../../../shared/bots/bot-items'

type WorkerEnd = {
  outcome?: AgentTurnOutcome
  durationMs?: number
  /** The duration as the desktop chat words it: "Worked for 5m 27s", "Failed after 12s". */
  durationText?: string
}

export type GatewayStatusUpdate = WorkerEnd & {
  id: string
  at: number
  action: 'status' | 'started' | 'reported' | 'handoff' | 'asked' | 'not_sent'
  /** With `status`: where the change left the item, and whether it made it. */
  status?: BotItemStatus
  created?: true
  /** One cleaned line, never the title of the group's item; empty when there is nothing to add. */
  text: string
  /** The agent whose mark the row draws. */
  agent?: string
  /** The worker or bot it is from, or the bot a request went to. */
  name?: string
  botId?: string
  conversationId?: string
  /** One change to several items at once, which belongs to no item's group. */
  items?: BotItemNoteItem[]
}

/** The fields a `kind: 'update_group'` row adds. The item's are absent when the updates name none. */
export type GatewayStatusGroup = WorkerEnd & {
  itemTitle?: string
  workerSummary?: string
  updates: GatewayStatusUpdate[]
}
