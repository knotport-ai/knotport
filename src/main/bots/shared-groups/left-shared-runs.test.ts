import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatRequestError } from '../../people/chat/chat-http-request'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { settleLeftSharedRuns } from './left-shared-runs'

const OWNER = 'acct_owner'
let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

const NOW = Date.parse('2026-12-09T00:00:00.000Z')

function claim(runId: string, conversationId = 'conv_1', at = NOW): void {
  db.claimSharedBotRun(
    {
      runId,
      conversationId,
      botId: 'bot_1',
      ownerAccountId: OWNER,
      requesterAccountId: OWNER,
      triggerMessageId: 'msg',
      triggerSequence: 1,
      kind: 'turn',
      delegationId: null,
      parentRunId: null
    },
    at
  )
}

async function settle(
  listOpenRunIds: (conversationId: string) => Promise<readonly string[] | null>,
  inHand: string[] = []
) {
  const end = vi.fn(async (_run: { runId: string }) => {})
  const onError = vi.fn()
  await settleLeftSharedRuns({
    ledger: db,
    ownerAccountId: OWNER,
    isInHand: (runId) => inHand.includes(runId),
    listOpenRunIds,
    end,
    onError,
    now: () => NOW
  })
  return { ended: end.mock.calls.map(([run]) => run.runId), onError }
}

it('ends only the runs the server no longer lists and nobody here works on', async () => {
  for (const id of ['gone', 'listed', 'in-hand']) {
    claim(id)
  }
  expect((await settle(async () => ['listed'], ['in-hand'])).ended).toEqual(['gone'])
  expect(db.getSharedBotRun('gone')?.phase).toBe('ended')
  expect(db.getSharedBotRun('listed')?.phase).toBe('starting')
  // Settled once: the next connect finds nothing to end.
  expect((await settle(async () => ['listed'], ['in-hand'])).ended).toEqual([])
})

it('leaves a run that was claimed again while the list was read', async () => {
  claim('again', 'conv_1', 1_000)
  const { ended } = await settle(async () => {
    claim('again', 'conv_1', 2_000)
    return []
  })
  expect(ended).toEqual([])
})

it('waits out a run’s longest life when an older server cannot list its runs', async () => {
  claim('young')
  claim('old', 'conv_1', NOW - 2 * 60 * 60_000)
  const { ended } = await settle(async () => {
    throw new ChatRequestError(404, undefined, null, false, null)
  })
  expect(ended).toEqual(['old'])
})

it('goes on to the other chats when one cannot be asked', async () => {
  claim('a', 'conv_a')
  claim('b', 'conv_b')
  const { ended, onError } = await settle(async (id) => {
    if (id === 'conv_a') {
      throw new Error('offline')
    }
    return []
  })
  expect(ended).toEqual(['b'])
  expect(onError).toHaveBeenCalledOnce()
  expect(db.getSharedBotRun('a')?.phase).toBe('starting')
})
