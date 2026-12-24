import type { ConversationId } from '../../../shared/conversations/chat-view'
import {
  parseConversationPreferencesResponse,
  type ConversationPreferencesSnapshot
} from '../../../shared/conversations/chat-wire'
import type { SyncAuth } from '../people-sync-client'

type HttpCall = (auth: SyncAuth, method: 'PATCH', path: string, body?: unknown) => Promise<unknown>

export function chatSyncPreferenceRoutes(call: HttpCall) {
  return {
    updateConversationPreferences: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId: string
        mutedUntil?: string | null
        markedUnreadAt?: null
      }
    ): Promise<ConversationPreferencesSnapshot> =>
      parseConversationPreferencesResponse(
        await call(
          auth,
          'PATCH',
          `/v2/chat/conversations/${encodeURIComponent(args.conversationId)}/preferences`,
          {
            client_operation_id: args.clientOperationId,
            ...(args.mutedUntil !== undefined ? { muted_until: args.mutedUntil } : {}),
            ...(args.markedUnreadAt !== undefined ? { marked_unread_at: args.markedUnreadAt } : {})
          }
        )
      )
  }
}
