import type { DelegationView } from '../conversations/delegation-wire'

/** How far an open delegation to a bot is, as its run says; `requested` alone does not tell. */
export type BotDelegationProgress =
  | 'not-started'
  | 'waiting-for-owner-approval'
  | 'working'
  | 'host-offline'

export type BotDelegationEntry = {
  delegation: DelegationView
  direction: 'incoming' | 'outgoing'
  conversationTitle: string
  fromName: string
  toName: string
  /** Null once it is settled, or while it waits for an answer. */
  progress: BotDelegationProgress | null
}

export type BotDelegationsResult = {
  botId: string
  botName: string
  /** The shared chats that were looked through. */
  chatCount: number
  /** Open ones first, then the latest changed. */
  entries: BotDelegationEntry[]
  /** How many match, shown or not. */
  total: number
  /** Chats the service did not answer for: what is listed of them may be behind, or missing. */
  unchecked: string[]
}
