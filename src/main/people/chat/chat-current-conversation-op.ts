// Reads one chat from the service and stores it as it is now, for a chat this computer lacks or has under an
// older ID.
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatResult, ConversationId } from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot } from '../../../shared/conversations/chat-wire'
import type { GroupServiceContext } from './chat-group-service-ops'
import { callChatApi, CHAT_OFF_RESULT, enqueueChatSyncWork } from './chat-session-runner'

const NOT_FOUND = { ok: false, error: { kind: 'not-found' } } as const

/** Without `peerAccountId` the chat has to be a group. Stores nothing once this account is no longer in it. */
export async function readCurrentConversationOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; peerAccountId?: AccountId }
): Promise<ChatResult<void>> {
  const { session: s, cb } = ctx
  let result: ChatResult<void> = CHAT_OFF_RESULT
  // In turn with sync: a removal that arrives during the read is applied after it, not undone by it.
  await enqueueChatSyncWork(s, cb, async () => {
    result = await readAndStore(ctx, args)
  })
  return result
}

async function readAndStore(
  { session: s, client, withAuth, cb }: GroupServiceContext,
  { conversationId, peerAccountId }: { conversationId: ConversationId; peerAccountId?: AccountId }
): Promise<ChatResult<void>> {
  const read = await callChatApi(s, withAuth, cb, (auth) =>
    client.getConversation(auth, conversationId)
  )
  if (!read.ok) {
    return read
  }
  await s.store.ready()
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  const snapshot = read.value
  if (
    snapshot.id !== conversationId ||
    snapshot.kind !== (peerAccountId ? 'direct' : 'group') ||
    !isActiveMember(snapshot, s.accountId) ||
    (peerAccountId && !isMember(snapshot, peerAccountId))
  ) {
    return NOT_FOUND
  }
  const replaced = peerAccountId ? s.store.getConversationByPeer(peerAccountId)?.id : undefined
  const stored = peerAccountId
    ? await s.store.upsertConversation(snapshot, { isCurrent: true })
    : await s.store.upsertGroupConversation(snapshot)
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!stored) {
    return NOT_FOUND
  }
  cb.emit(replaced && replaced !== stored.id ? [replaced, stored.id] : [stored.id])
  return { ok: true, value: undefined }
}

function isMember(snapshot: ConversationSnapshot, accountId: AccountId): boolean {
  return snapshot.members.some((member) => member.account_id === accountId)
}

function isActiveMember(snapshot: ConversationSnapshot, accountId: AccountId): boolean {
  return snapshot.members.some(
    (member) => member.account_id === accountId && member.membership_state === 'active'
  )
}
