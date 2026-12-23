import { afterEach, beforeEach, expect, it } from 'vitest'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { RpcContext } from '../core'
import { peerCallParent, peerCallParentFields, recordPeerCallParent } from './bots-peer-call-parent'

const OWNER = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const CONVERSATION = '0193a600-1122-7000-8abc-001122334499'
const DELEGATION = '0193a700-1111-7000-8000-000000000001'
const SESSION = 'bot-group-member-1-confined-abc'
const RUN = '0193a610-3300-7000-8001-112233445566'

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  db.claimSharedBotRun({
    runId: RUN,
    conversationId: CONVERSATION,
    botId: 'bot_self',
    ownerAccountId: OWNER,
    requesterAccountId: 'acct_peer',
    triggerMessageId: 'msg_1',
    triggerSequence: 1,
    kind: 'turn',
    delegationId: null,
    parentRunId: null
  })
  db.bindSharedBotRunSession(RUN, SESSION)
})
afterEach(() => db.close())

type FakeItem = { uid: string; ownerBotId?: string; chatId?: string }

function contextWith(runItem: FakeItem | null, homeItems: FakeItem[] = []): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every field the lookup reads.
  return {
    runtime: {
      getOrchestrationDb: () => db,
      botItems: {
        people: { store: () => ({ get: async () => runItem }) },
        store: () => ({ chatActivityItems: async () => homeItems }),
        chatRootOf: (id: string) => id
      }
    }
  } as unknown as RpcContext
}
const from = { callerSessionId: SESSION }

it('names the sending bot’s own run and its item, and keeps the link here', async () => {
  const context = contextWith({ uid: RUN, ownerBotId: 'bot_self' })
  const parent = await peerCallParent(from, context, 'bot_self')
  expect(peerCallParentFields(parent)).toEqual({
    parentRunId: RUN,
    parentItemRef: `bot-item:${RUN}`
  })
  recordPeerCallParent(context, DELEGATION, parent)
  expect(db.sharedDelegationParent(DELEGATION)).toMatchObject({
    run: { runId: RUN },
    itemUid: RUN
  })
})

it('leaves out an item that was never made, and a run of another bot', async () => {
  expect(peerCallParentFields(await peerCallParent(from, contextWith(null), 'bot_self'))).toEqual({
    parentRunId: RUN
  })
  expect(await peerCallParent(from, contextWith(null), 'bot_other')).toEqual({})
})

it('still names a run that was stopped, so the server can refuse the call', async () => {
  db.moveSharedBotRun(RUN, 'canceled', 'ended')
  expect(await peerCallParent(from, contextWith(null), 'bot_self')).toEqual({ runId: RUN })
})

it('names no run for one that completed', async () => {
  db.moveSharedBotRun(RUN, 'completed', 'ended')
  expect(await peerCallParent(from, contextWith(null), 'bot_self')).toEqual({})
})

it('names the one item the bot’s own chat has open, and none when it cannot tell', async () => {
  const chat = { callerSessionId: 'home-chat' }
  const item = { uid: 'item-1', chatId: 'home-chat' }
  expect(await peerCallParent(chat, contextWith(null, [item]), 'bot_self')).toEqual({
    itemUid: 'item-1'
  })
  const two = [item, { ...item, uid: 'item-2' }]
  expect(await peerCallParent(chat, contextWith(null, two), 'bot_self')).toEqual({})
})
