import { createContext } from 'react'
import type { BotItemNoteItem } from '../../../../../../shared/bots/bot-item-note'

/** What a bot's chat knows of a row beyond its message: the item its open fold's header names, so the
 *  row says the rest, and whether the row ends its worker's run. Null in any other chat. */
export const NativeChatBotFoldContext = createContext<{
  item?: BotItemNoteItem
  /** In a fold, the updates that end their worker's run. */
  workerEndIds?: ReadonlySet<string>
  /** The row stands alone and ends its worker's run. */
  endsWorker?: true
} | null>(null)

export const ENDS_WORKER = { endsWorker: true } as const
