// The runtime's own chats, bots and workers, as the conversation seam reaches them.
import { runtimeBotConversations } from '../bots/bot-conversations'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { runtimeChatHost } from './external-conversation-chat'
import type { ExternalConversationHost } from './external-conversation-host'

export function runtimeConversationHost(runtime: KnotportRuntimeService): ExternalConversationHost {
  return {
    chat: runtimeChatHost(runtime),
    bots: runtimeBotConversations(runtime),
    // Only workers a turn its thread woke started show there; others stay in Knotport.
    workers: {
      read: async (sessionIds) => {
        const { readConnectorWorkerActivity } =
          await import('../runtime/rpc/methods/orchestration/worker/connector-worker-activity')
        return readConnectorWorkerActivity(runtime, sessionIds)
      }
    }
  }
}
