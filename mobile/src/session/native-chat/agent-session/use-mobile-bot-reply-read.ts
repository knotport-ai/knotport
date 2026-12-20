import { useEffect, useMemo } from 'react'
import * as z from 'zod'
import type { AgentJournalRenderItem } from '../../../../../src/shared/agent-session/journal/agent-session-journal-types'
import { structuredVisibleReply } from '../../../../../src/shared/agent-session/requests/structured-visible-reply'
import { rowsBesideStreamedText } from '../../../../../src/shared/agent-session/view/structured-agent-session-streamed-text-rows'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../../transport/rpc/rpc-operation-result-reader'

const chatsSeen = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.chats.seen',
    method: 'bots.chats.seen',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('bot-chat-seen', z.unknown())
  })
)

export function useMobileBotReplyRead(
  client: RpcClient | null,
  viewing: boolean,
  sessionId: string | null,
  items: readonly AgentJournalRenderItem[]
): void {
  const rows = rowsBesideStreamedText(items)
  const turnId = useMemo(
    () => (viewing ? structuredVisibleReply(rows)?.observedTurnId : undefined),
    [viewing, rows]
  )
  useEffect(() => {
    if (client && viewing && sessionId) {
      void chatsSeen
        .request(client, {
          sessionIds: [sessionId],
          ...(turnId ? { replies: [{ sessionId, turnId }] } : {})
        })
        .catch(() => {})
    }
  }, [client, viewing, sessionId, turnId])
}
