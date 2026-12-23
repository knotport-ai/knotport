// Reads a chat's delegations from the server, and says whether it answered.
import type { ChatResult, ConversationId } from '../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../shared/conversations/chat-wire'
import type { ChatDelegationOpsContext } from './chat-delegation-service-ops'
import { callChatApi, CHAT_OFF_RESULT } from './chat-session-runner'

/** When not up to date, the list is what this computer already knew. */
export type DelegationsNow = { delegations: DelegationView[]; upToDate: boolean }

export async function listDelegationsNow(
  { session, client, withAuth, cb }: ChatDelegationOpsContext,
  args: { conversationId: ConversationId; limit?: number }
): Promise<ChatResult<DelegationsNow>> {
  const all = { ...args, state: 'all' as const }
  const fetched = await callChatApi(session, withAuth, cb, (auth) =>
    client.listDelegations(auth, all)
  )
  if (!cb.isCurrent(session)) {
    return CHAT_OFF_RESULT
  }
  if (fetched.ok && fetched.value.length > 0) {
    await session.store.upsertDelegations(fetched.value)
  }
  const delegations = await session.store.listDelegations(args.conversationId, all)
  return { ok: true, value: { delegations, upToDate: fetched.ok } }
}
