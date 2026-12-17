import { agentSessionFailureFact } from '../../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../../shared/agent-session/failures/agent-session-failure-words'
import { botTurnIntent } from '../../../../../shared/bots/bot-turn-intent'
import { withBotFailoverReservation } from '../../../../providers/failover/bot-failover-reservation'
import { continueSession } from '../../../../providers/failover/session-failover-actions'
import { admittedStructuredSubmission } from '../../observations/structured-agent-session-submission-presentation'
import { afterEach, expect, it } from 'vitest'
import {
  agentJournalItemKey,
  agentJournalSubmissionKey
} from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  HOST_TEST_NOW,
  HOST_TEST_THREAD as threadId,
  HOST_TEST_SESSION as sessionId
} from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

let rig: QueuedMessageTestRig
afterEach(async () => rig?.dispose())

async function setup(ownerBotId?: string, mode?: 'inject' | 'queue') {
  rig = await createQueuedMessageTestRig({
    wrapAdapter: (adapter) => ({ ...adapter, steeringMode: () => mode })
  })
  const id = await rig.workingSend({ ownerBotId })
  await rig.settleAccepted(id, 'first')
  const identity = { provider: 'codex', threadId, turnId: `turn-of-${id}`, ordinal: 0 } as const
  const turn = (state: 'running' | 'completed') =>
    rig.journal().appendItem(
      identity,
      {
        kind: 'turn',
        turnId: identity.turnId,
        userItemId: agentJournalSubmissionKey(id),
        state,
        startedAt: HOST_TEST_NOW,
        ...(state === 'completed'
          ? { completedAt: HOST_TEST_NOW + 1, outcome: 'success' as const }
          : {})
      },
      { fence: 1, turnScope: { kind: 'thread' } }
    )
  await turn('running')
  const work = await rig.host.currentWork(sessionId)
  expect(work?.activeTurnId()).toBe(identity.turnId)
  const binding = {
    ownerBotId: 'helper',
    botTurnEpoch: work!.cursor.epoch,
    steerIntoTurnItemId: agentJournalItemKey(identity)
  }
  return { turn, binding }
}

it('rejects stale steering without ending or steering the running child', async () => {
  const { binding } = await setup('helper', 'inject')
  rig.adapter.brokerRefresh = () => 'replace'
  const send = rig.send('Revise the current task', undefined, binding)
  expect(await send.result).toMatchObject({ ok: true })
  await eventually(async () =>
    expect(await rig.handoff(send.id)).toMatchObject({
      dispatchState: 'rejected',
      rejection: { kind: 'brokerReconnect' }
    })
  )
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  expect(rig.closeSession).not.toHaveBeenCalled()
})

it('binds an owner correction to the opening operation through automatic claim', async () => {
  const { binding } = await setup('helper', 'inject')
  const send = rig.send('Use revised prices', undefined, binding)
  expect(await send.result).toMatchObject({ ok: true })
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBe(binding.steerIntoTurnItemId)
  expect(await rig.handoff(send.id)).toMatchObject({
    ownerBotId: 'helper',
    steerIntoTurnItemId: binding.steerIntoTurnItemId
  })
  const handoff = (await rig.handoff(send.id))!
  expect(admittedStructuredSubmission(handoff, false)).toMatchObject({
    dispatchState: 'unknown',
    recovered: true,
    awaitingSteerReceipt: true
  })
  expect(admittedStructuredSubmission(handoff, true).awaitingSteerReceipt).toBeUndefined()
  expect(rig.starts).toHaveBeenCalledTimes(1)
  expect(rig.cancelTurn).not.toHaveBeenCalled()
})

it.each([
  'unverified',
  'different-bot',
  'new-turn',
  'unknown',
  'queue',
  'command',
  'model',
  'effort',
  'permission'
] as const)('keeps %s visible until idle', async (reason) => {
  const { turn, binding } = await setup(
    reason === 'unverified' ? undefined : reason === 'different-bot' ? 'other' : 'helper',
    reason === 'unknown' ? undefined : reason === 'queue' ? 'queue' : 'inject'
  )
  const send = rig.send(reason === 'command' ? '/compact' : 'Revised prices', undefined, {
    ...binding,
    ...(reason === 'new-turn' ? { steerIntoTurnItemId: 'previous' } : {}),
    ...(reason === 'model' || reason === 'effort'
      ? { carried: { [reason]: reason === 'effort' ? 'high' : 'new-model' } }
      : {}),
    ...(reason === 'permission'
      ? { targetSelection: { agent: 'codex', permissionMode: 'ask' } }
      : {})
  })
  expect(await send.result).toMatchObject({ ok: true })
  expect(await rig.drafts()).toEqual([{ messageId: send.id, state: 'waiting' }])
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  if (reason === 'new-turn' || reason === 'queue') {
    await rig.sendNow(send.id)
    expect(rig.dispatch).toHaveBeenCalledTimes(1)
  }
  if (reason === 'permission') {
    return
  }
  await turn('completed')
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBeNull()
  expect(rig.cancelTurn).not.toHaveBeenCalled()
})

it('keeps the same target through crash recovery and refuses a replaced epoch', async () => {
  const { binding } = await setup('helper', 'queue')
  const wrong = rig.send('stale', undefined, { ...binding, botTurnEpoch: 'retired' })
  expect(await wrong.result).toMatchObject({ ok: false })
  const send = rig.send('save me', undefined, binding)
  expect(await send.result).toMatchObject({ ok: true })
  await rig.crashRestartHostFromDisk()
  await rig.host.history({ sessionId, direction: 'tail' })
  expect(await rig.journal().queuedMessages.get(send.id)).toMatchObject({
    steerIntoTurnItemId: binding.steerIntoTurnItemId,
    ownerBotId: 'helper'
  })
})

it('cannot promote an unverified sender into an owner turn with Send now', async () => {
  const { turn, binding } = await setup('helper', 'inject')
  const send = rig.send('Another person', undefined, {
    botChat: true,
    steerIntoTurnItemId: binding.steerIntoTurnItemId,
    botTurnEpoch: binding.botTurnEpoch
  })
  expect(await send.result).toMatchObject({ ok: true, value: { queued: {} } })
  await rig.sendNow(send.id)
  expect(await rig.journal().queuedMessages.get(send.id)).toMatchObject({
    botIdleOnly: true,
    deliveryMode: 'queue'
  })
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  await turn('completed')
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBeNull()
  expect(rig.cancelTurn).not.toHaveBeenCalled()
})

it('refuses a delayed correction while a replacement turn is active, then sends it once', async () => {
  const { turn, binding } = await setup('helper', 'inject')
  await turn('completed')
  const other = await rig.workingSend({ internal: true })
  await rig.settleAccepted(other, 'background')
  const identity = { provider: 'codex', threadId, turnId: 'later', ordinal: 0 } as const
  const next = (state: 'running' | 'completed') =>
    rig.journal().appendItem(
      identity,
      {
        kind: 'turn',
        turnId: identity.turnId,
        userItemId: agentJournalSubmissionKey(other),
        state,
        startedAt: HOST_TEST_NOW + 2,
        ...(state === 'completed'
          ? { completedAt: HOST_TEST_NOW + 3, outcome: 'success' as const }
          : {})
      },
      { fence: 1, turnScope: { kind: 'thread' } }
    )
  await next('running')
  expect((await rig.host.currentWork(sessionId))?.activeTurnId()).toBe('later')
  const delayed = rig.send('Delayed', undefined, binding)
  expect(await delayed.result).toMatchObject({ ok: true, value: { queued: {} } })
  await rig.sendNow(delayed.id)
  expect(rig.dispatch).toHaveBeenCalledTimes(2)
  await next('completed')
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(3))
  expect(rig.dispatch.mock.calls[2][0].botTurnItemId).toBeNull()
  expect(rig.cancelTurn).not.toHaveBeenCalled()
})

it('keeps a pre-switch card separate without blocking a fresh correction of the running owner turn', async () => {
  const { binding } = await setup('helper', 'inject')
  const old = rig.send('Earlier draft', 'queue-if-active', {
    ownerBotId: 'helper',
    optionsAgent: 'claude'
  })
  expect(await old.result).toMatchObject({ ok: true, value: { queued: { messageId: old.id } } })
  for (let i = 0; i < 2; i++) {
    expect(await rig.sendNow(old.id)).toMatchObject({
      ok: true,
      value: { queued: { messageId: old.id, state: 'waiting' } }
    })
  }
  const fresh = rig.send('Current correction', undefined, binding)
  expect(await fresh.result).toMatchObject({ ok: true })
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBe(binding.steerIntoTurnItemId)
  expect(await rig.drafts()).toEqual([{ messageId: old.id, state: 'waiting' }])
  expect(rig.cancelTurn).not.toHaveBeenCalled()
})

async function history() {
  const page = await rig.host.history({ sessionId, direction: 'tail' })
  if (!page.ok) {
    throw new Error('missing history')
  }
  return page.page
}

it.each([true, false])(
  'pins a correction during startup and resolves the provider alias, receipt first: %s',
  async (receiptFirst) => {
    rig = await createQueuedMessageTestRig({
      wrapAdapter: (adapter) => ({ ...adapter, steeringMode: () => 'inject' })
    })
    const ownerBotId = 'helper'
    const id = await rig.workingSend({ ownerBotId })
    const page = await history()
    const target = botTurnIntent(page.items, rig.journal().cursor().epoch, null, page.submissions)
    expect(target.steerIntoTurnItemId).toBe(agentJournalSubmissionKey(id))
    const quick = rig.send('Quick correction', undefined, { ownerBotId, ...target })
    expect(await quick.result).toMatchObject({ ok: true, value: { queued: {} } })
    expect((await history()).queuedMessages).toMatchObject([
      { messageId: quick.id, botSteer: true }
    ])
    const identity = { provider: 'codex', threadId, turnId: 'provider', ordinal: 1 } as const
    if (receiptFirst) {
      await rig.settleAccepted(id, 'first')
    }
    await rig.journal().appendItem(
      identity,
      {
        kind: 'turn',
        turnId: 'provider',
        state: 'running',
        userItemId: agentJournalItemKey({ ...identity, turnId: 'turn-first', ordinal: 0 }),
        startedAt: HOST_TEST_NOW
      },
      { fence: 1, turnScope: { kind: 'thread' } }
    )
    if (!receiptFirst) {
      await rig.settleAccepted(id, 'first')
    }
    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
    expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBe(agentJournalItemKey(identity))
    expect(rig.starts).toHaveBeenCalledTimes(1)
  }
)

it('uses only a verified continuation when a third message races the provider switch', async () => {
  const { binding } = await setup('helper', 'queue')
  const correction = rig.send('Early correction', undefined, binding)
  await correction.result
  const open = (await history()).items.find((item) => item.itemId === binding.steerIntoTurnItemId)!
  if (open.body.kind !== 'turn') {
    throw new Error('missing opener')
  }
  await rig
    .journal()
    .appendItem(
      { provider: 'codex', threadId, turnId: open.body.turnId, ordinal: 0 },
      { ...open.body, state: 'completed', outcome: 'failure', completedAt: HOST_TEST_NOW + 1 },
      { fence: 1, turnScope: { kind: 'thread' } }
    )
  await withBotFailoverReservation(sessionId, 'helper', open.itemId, async (operationId) => {
    const during = rig.send('During switch', undefined, binding)
    expect(await during.result).toMatchObject({ ok: true, value: { queued: {} } })
    await continueSession(rig.host, sessionId, 'Continue', operationId)
    expect(await rig.submission(operationId)).toMatchObject({
      ownerBotId: 'helper',
      botContinuationOf: open.itemId
    })
    const lagging = rig.send('Still showing the failed turn', undefined, binding)
    expect(await lagging.result).toMatchObject({ ok: true, value: { queued: {} } })
    for (const id of [correction.id, during.id, lagging.id]) {
      expect(await rig.journal().queuedMessages.get(id)).toMatchObject({
        steerIntoTurnItemId: agentJournalSubmissionKey(operationId)
      })
    }
  })
})

it('accepts only a matching owner operation while provider startup is held', async () => {
  rig = await createQueuedMessageTestRig({
    starting: true,
    wrapAdapter: (adapter) => ({ ...adapter, steeringMode: () => 'inject' })
  })
  const ownerBotId = 'helper'
  const opening = rig.send('Start the request', undefined, { ownerBotId })
  expect(await opening.result).toMatchObject({ ok: true })
  const h = await history()
  const binding = botTurnIntent(h.items, rig.journal().cursor().epoch, null, h.submissions)
  expect(binding.steerIntoTurnItemId).toBe(agentJournalSubmissionKey(opening.id))
  for (const owner of [ownerBotId, 'another']) {
    const sent = rig.send('Quick follow-up', undefined, { ...binding, ownerBotId: owner })
    expect(await sent.result).toMatchObject({ ok: true, value: { queued: {} } })
    const card = await rig.journal().queuedMessages.get(sent.id)
    expect(card?.steerIntoTurnItemId).toBe(
      owner === ownerBotId ? binding.steerIntoTurnItemId : undefined
    )
  }
  expect(rig.dispatch).not.toHaveBeenCalled()
  await rig.proveStart()
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(1))
})

it('holds a bound correction when the terminal failure report beats turn completion', async () => {
  const { binding } = await setup('helper', 'inject')
  await rig.journal().appendItem(
    { provider: 'knotport', clientMessageId: 'usage-limit' },
    {
      kind: 'status',
      ...agentSessionFailureWords(
        agentSessionFailureFact('usageLimitReached', { usageLimit: {} }),
        { surface: 'row' }
      )
    },
    { fence: 1, turnScope: { kind: 'turn', turnItemId: binding.steerIntoTurnItemId } }
  )
  const correction = rig.send('Wait for the next agent', undefined, binding)
  await correction.result
  await history()
  expect((await rig.journal().queuedMessages.get(correction.id))?.state).toBe('waiting')
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
})
