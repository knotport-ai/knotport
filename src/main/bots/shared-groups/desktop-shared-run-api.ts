// The server calls of a run, each answer of which is written down where the run is kept here.
import type { ChatService } from '../../people/chat/chat-service'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type { DesktopSharedRunRecord } from './desktop-shared-run-record'
import type { SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'

export function createRecordedRunApi(deps: {
  chat: Pick<ChatService, 'agentRuns'>
  chatClient: ChatSyncClient
  record: DesktopSharedRunRecord
  isCurrent: () => boolean
}): SharedGroupBotRunnerDeps['api'] {
  const { chat, chatClient, record, isCurrent } = deps
  return {
    listPendingAgentRuns: (auth, args) => chatClient.listPendingAgentRuns(auth, args),
    claimAgentRun: async (auth, args) => {
      const claimed = await chatClient.claimAgentRun(auth, args)
      record.claimed(claimed)
      return claimed
    },
    heartbeatAgentRun: async (auth, args) => {
      const updated = await chatClient.heartbeatAgentRun(auth, args)
      record.renewed(args, updated)
      return updated
    },
    completeAgentRun: async (auth, args) => {
      const ended = await chatClient.completeAgentRun(auth, args)
      record.ended(ended)
      return ended
    },
    sendBotReply: async (auth, args) => {
      const snapshot = await chatClient.sendMessage(auth, {
        conversationId: args.conversationId,
        clientMessageId: args.clientMessageId,
        body: args.body,
        kind: 'bot_reply',
        senderBotId: args.senderBotId,
        ...(args.runId ? { runId: args.runId, leaseToken: args.leaseToken } : {}),
        metadata: args.metadata
      })
      record.replied(args.runId, snapshot?.conversation_sequence)
      if (isCurrent() && typeof chat.agentRuns.recordBotReplyMessage === 'function') {
        const mirroredSnapshot =
          snapshot && typeof snapshot === 'object' && 'conversation_id' in snapshot
            ? { ...snapshot, metadata: { ...args.metadata, ...snapshot.metadata } }
            : snapshot
        await chat.agentRuns.recordBotReplyMessage(mirroredSnapshot).catch(() => undefined)
      }
      return snapshot
    }
  }
}
