// Electron-free worker protocol between `ChatStoreWorkerClient` and `people-chat-store-worker-entry`.
import type { AccountId } from '../../../shared/conversations/people'
import type {
  ConversationId,
  DirectConversationView,
  GroupConversationView
} from '../../../shared/conversations/chat-view'

export type ChatStoreProjection = {
  syncHead: { cursor: string; streamSeq: number } | null
  conversationsByPeer: Partial<Record<AccountId, DirectConversationView>>
  groups: GroupConversationView[]
  botSessionIdsByConversation?: Partial<Record<ConversationId, string[]>>
  hasUndeliveredOutgoing: boolean
}

export type ChatStoreWorkerRequest = {
  id: number
  accountId: AccountId
  dbPath: string
  op: string
  args: unknown[]
}

export type ChatStoreWorkerResponse =
  | { id: number; ok: true; value: unknown; projection?: ChatStoreProjection }
  | { id: number; ok: false; error: string }
