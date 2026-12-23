import { expect, it } from 'vitest'
import type { ChatSnapshot, MessageView } from '../../../shared/conversations/chat-view'
import type { SharedChatTurnContext } from '../../../shared/conversations/shared-chat-context-contract'
import type { ChatService } from '../../people/chat/chat-service'
import type { SharedBotRun } from '../../runtime/orchestration/db/shared-bot-runs/shared-bot-run-store'
import { readDesktopSharedChatMemory } from './desktop-shared-chat-memory'
import {
  DM_CONV_ID,
  OWNER_ID,
  PEER_ID,
  makeClaimedRun
} from './desktop-shared-group-bot-runner.test-fixture'

const messages = [1, 2, 3, 4, 5, 6].map((sequence) => ({
  clientId: `client_${sequence}`,
  serverId: `msg_${sequence}`,
  serverSeq: sequence,
  conversationId: DM_CONV_ID,
  senderId: PEER_ID,
  senderKind: 'person',
  kind: 'text',
  body: `words ${sequence}`,
  createdAt: `2026-12-0${sequence}T00:00:00.000Z`,
  deletedAt: null
}))

const snapshot = {
  status: 'ready',
  accountId: OWNER_ID,
  conversationsByPeer: {},
  groups: [
    {
      id: DM_CONV_ID,
      title: 'Team',
      botMembers: [],
      members: [
        {
          accountId: PEER_ID,
          displayName: 'Lin',
          membershipState: 'active',
          joinedAt: '2026-12-05T00:00:00.000Z'
        }
      ]
    }
  ]
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the memory reads only the snapshot and pages of history.
const chat = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields above are read.
  snapshot: () => snapshot as unknown as ChatSnapshot,
  groups: {
    groupHistory: async (_id: string, { beforeSequence }: { beforeSequence: number }) => ({
      ok: true,
      value: {
        conversation: null,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields above are read.
        messages: messages.filter(
          ({ serverSeq }) => serverSeq === beforeSequence - 1
        ) as unknown as MessageView[],
        nextBeforeSequence: null,
        hasMore: false
      }
    })
  }
} as unknown as ChatService

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the two sequences are read.
const turns = [5, 3, 1].map((triggerSequence) => ({
  triggerSequence,
  replySequence: triggerSequence + 1
})) as SharedBotRun[]

const contract = (visibleFromSequence: number): SharedChatTurnContext => ({
  source: 'contract',
  authorized: true,
  visibleFromSequence
})

it.each([
  ['a member from their join point', PEER_ID, contract(3), [3, 5]],
  ['a member not from an answer to an older request', PEER_ID, contract(4), [5]],
  ['a member who joined after all of it', PEER_ID, contract(7), []],
  ['a member the server lets see all', PEER_ID, contract(0), [1, 3, 5]],
  ['a member by when they joined, under an older server', PEER_ID, { source: 'local' }, [5]],
  ['the owner all of it', OWNER_ID, contract(7), [1, 3, 5]]
] as const)('gives %s', async (_who, requester, context, asked) => {
  const memory = await readDesktopSharedChatMemory({
    chat,
    db: { answeredSharedBotTurns: () => turns },
    claimed: makeClaimedRun({ requester_account_id: requester }),
    context,
    beforeSequence: 7
  })
  expect(memory.map((turn) => turn.asked.body)).toEqual(
    asked.map((sequence) => `words ${sequence}`)
  )
})
