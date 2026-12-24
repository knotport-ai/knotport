// The viewer's own settings for a chat, kept by the server so every device agrees.
import { randomUUID } from 'node:crypto'
import type { ChatResult, ConversationId } from '../../../shared/conversations/chat-view'
import type { GroupServiceContext } from './chat-group-service-ops'
import { callChatApi, CHAT_OFF_RESULT } from './chat-session-runner'

/** The server keeps a mute as a time to run out at; this one never does. Every client writes the same. */
const MUTED_FOREVER = '9999-12-31T23:59:59Z'

/** Mutes or unmutes a chat, one-to-one or group, on all of the viewer's devices. */
export async function setConversationMutedOp(
  ctx: GroupServiceContext,
  args: { conversationId: ConversationId; muted: boolean }
): Promise<ChatResult<void>> {
  return updatePreferences(ctx, {
    conversationId: args.conversationId,
    mutedUntil: args.muted ? MUTED_FOREVER : null
  })
}

/** Takes back "mark as unread" where the read position was already at the end, so no receipt says it. */
export async function clearMarkedUnreadOp(
  ctx: GroupServiceContext,
  conversationId: ConversationId
): Promise<ChatResult<void>> {
  return updatePreferences(ctx, { conversationId, markedUnreadAt: null })
}

async function updatePreferences(
  { session: s, client, withAuth, cb }: GroupServiceContext,
  change: { conversationId: ConversationId; mutedUntil?: string | null; markedUnreadAt?: null }
): Promise<ChatResult<void>> {
  const clientOperationId = randomUUID()
  const res = await callChatApi(s, withAuth, cb, (auth) =>
    client.updateConversationPreferences(auth, { ...change, clientOperationId })
  )
  if (!cb.isCurrent(s)) {
    return CHAT_OFF_RESULT
  }
  if (!res.ok) {
    return res
  }
  if (await s.store.applyConversationPreferences(res.value)) {
    cb.emit([change.conversationId])
  }
  return { ok: true, value: undefined }
}
