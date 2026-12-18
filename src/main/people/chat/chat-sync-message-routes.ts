import type {
  ConversationId,
  EditMessageArgs,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import * as wire from '../../../shared/conversations/chat-wire'
import type { SyncAuth } from '../people-sync-client'

type HttpCall = (
  auth: SyncAuth,
  method: 'GET' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
) => Promise<unknown>

const enc = encodeURIComponent
export function chatSyncMessageRoutes(call: HttpCall) {
  return {
    listReaders: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; messageId: ServerMessageId; limit?: number }
    ): Promise<wire.MessageReadersResponse> => {
      const query = args.limit !== undefined ? `?limit=${enc(String(args.limit))}` : ''
      return wire.parseMessageReadersResponse(
        await call(
          auth,
          'GET',
          `/v2/chat/conversations/${enc(args.conversationId)}/messages/${enc(args.messageId)}/readers${query}`
        )
      )
    },

    editMessage: async (auth: SyncAuth, args: EditMessageArgs): Promise<wire.MessageSnapshot> =>
      wire.parseSendMessageResponse(
        await call(
          auth,
          'PATCH',
          `/v2/chat/conversations/${enc(args.conversationId)}/messages/${enc(args.messageId)}`,
          {
            body: args.body,
            expected_version: args.expectedVersion,
            client_operation_id: args.clientOperationId
          }
        )
      ),

    deleteMessage: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; messageId: ServerMessageId }
    ): Promise<wire.MessageSnapshot> =>
      wire.parseSendMessageResponse(
        await call(
          auth,
          'DELETE',
          `/v2/chat/conversations/${enc(args.conversationId)}/messages/${enc(args.messageId)}`
        )
      )
  }
}
