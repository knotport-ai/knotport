import type {
  BotItemActor,
  BotItemChatKind,
  BotItemLinkKind,
  BotItemStatus
} from '../../shared/bots/bot-items'

export type BotItemSource = { kind: BotItemChatKind; title: string | null }

export type BotItemMadeBy = { botId: string; chatId: string }

/** An item row as stored. */
export type BotItemRecord = {
  uid: string
  number: number
  ownerBotId: string
  assigneeKind: 'owner' | null
  reassignEvent: number | null
  chatId: string
  source: BotItemSource
  madeBy: BotItemMadeBy | null
  /** The teammates it is for, by Knotport account, sorted; null: the owner's. */
  actsForAccounts: readonly string[] | null
  title: string
  description: string | null
  doneMeans: string | null
  status: BotItemStatus
  questionEvent: number | null
  /** Waiting: the status event that set it, whose note is what it waits on. */
  waitEvent: number | null
  closeNote: string | null
  /** The owner snoozed it until then; a new question, a close or the owner's own move clears it. */
  snoozedUntil: number | null
  version: number
  lastEventId: number
  lastActivityAt: number
  createdAt: number
  updatedAt: number
  closedAt: number | null
}

export type BotItemLinkRecord = {
  itemUid: string
  kind: BotItemLinkKind
  ref: string
  starterBotId?: string
  addedEvent: number
}

export type BotItemEventRecord = {
  action?: number
  id: number
  itemUid: string
  kind: string
  actor: BotItemActor
  data: Record<string, unknown>
  createdAt: number
}

/** One owed mail: what one write changed on one chat's items. Its id is its first event's. */
export type BotItemMail = {
  id: number
  ownerBotId: string
  chatId: string
  changes: { event: BotItemEventRecord; item: BotItemRecord }[]
}

export type BotItemReassignTarget =
  | { kind: 'bot'; botId: string; name: string | null; chatId?: string; source?: BotItemSource }
  | { kind: 'owner' }

export type BotItemReassignOptions = {
  note?: string
  expectedVersion?: number
  fromBotId?: string
  fromBotName?: string | null
  fromBotFolder?: string
}
