import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../src/shared/agent-session/journal/agent-session-journal-types'
import {
  boundary,
  replyTurnRows,
  say,
  think,
  tool
} from '../../../../../src/shared/agent-session/requests/structured-visible-reply.test-fixture'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import { useMobileBotReplyRead } from './use-mobile-bot-reply-read'

function OpenChat({ client, items }: { client: RpcClient; items: AgentJournalRenderItem[] }) {
  useMobileBotReplyRead(client, true, 'chat-one', items)
  return null
}

// #384: the phone reads the reply the count took, though a later wakeup in its turn ended quietly.
it('reports a reply a reply boundary, a tool call and a quiet marker follow as seen', async () => {
  const sendRequest = vi.fn(() => Promise.resolve({ type: 'bot-chat-seen' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the read only invokes sendRequest on the client.
  const client = { sendRequest } as unknown as RpcClient
  const items = replyTurnRows([
    { id: 'reply-1', rows: [say('Earlier answer.')] },
    {
      id: 'reply-2',
      rows: [think, tool, say('Synthetic answer.'), boundary, tool, say('\n\nNO_REPLY')]
    }
  ])
  await act(async () => {
    create(createElement(OpenChat, { client, items }))
  })
  expect(sendRequest).toHaveBeenCalledWith('bots.chats.seen', {
    sessionIds: ['chat-one'],
    replies: [{ sessionId: 'chat-one', turnId: 'reply-2' }]
  })
})
