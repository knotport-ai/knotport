// Asks the service which of two direct chats with one person exists now, and stores that one.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { WithSyncAuth } from '../people-service'
import {
  callChatApi,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-state'
import type { UnsettledDirectChat } from './chat-store-direct-replacement'
import type { ChatSyncClient } from './chat-sync-client'

export type DirectChatSettlement =
  | { kind: 'found'; changed: ConversationId[] }
  /** The service answered, and has no chat with this person. */
  | { kind: 'not_found' }
  /** The service gave no answer, so nothing is known yet. */
  | { kind: 'error' }

/** Only in turn with sync. */
export async function settleDirectChat(
  s: ActiveChatSession,
  client: ChatSyncClient,
  withAuth: WithSyncAuth,
  cb: ChatSessionRunnerCallbacks,
  { id, peerAccountId }: UnsettledDirectChat
): Promise<DirectChatSettlement> {
  const list = await callChatApi(s, withAuth, cb, (auth) => client.listConversations(auth))
  if (!list.ok || !cb.isCurrent(s)) {
    return { kind: 'error' }
  }
  const current = list.value.conversations.find(
    ({ kind, members }) =>
      kind === 'direct' && members.some((member) => member.account_id === peerAccountId)
  )
  if (!current) {
    return { kind: 'not_found' }
  }
  const before = s.store.getConversationByPeer(peerAccountId)?.id
  const stored = await s.store.upsertConversation(current, { isCurrent: true, insteadOf: id })
  const changed = stored ? [stored.id, ...(before && before !== stored.id ? [before] : [])] : []
  return { kind: 'found', changed }
}
