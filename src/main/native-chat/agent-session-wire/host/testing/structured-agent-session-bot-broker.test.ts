import { openOwnerTurn } from './structured-agent-session-owner-turn.test-fixture'
import { afterEach, expect, it } from 'vitest'
import { HOST_TEST_SESSION as sessionId } from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

let rig: QueuedMessageTestRig
afterEach(async () => rig?.dispose())

async function setup(ownerBotId: string, mode: 'inject' | 'queue') {
  let stale: 'replace' | 'reconnect' | undefined
  rig = await createQueuedMessageTestRig({
    restartable: true,
    wrapAdapter: (adapter) => ({
      ...adapter,
      steeringMode: () => mode,
      brokerRefresh: () => stale,
      keptLaunchOutgrown: async (_id, _, owes) =>
        stale === 'replace' ? !(await owes()) : undefined,
      acquire: async (input) => {
        stale = undefined
        return adapter.acquire(input)
      }
    })
  })
  return {
    ...(await openOwnerTurn(rig, ownerBotId)),
    refresh: (mode: 'replace' | 'reconnect' | undefined) => {
      stale = mode
    }
  }
}

it('parks a stale owner steer until idle, then sends once as a fresh owner turn', async () => {
  const { turn, binding, refresh } = await setup('helper', 'inject')
  refresh('replace')
  const send = rig.send('Revise the current task', undefined, binding)
  expect(await send.result).toMatchObject({ ok: true })
  const before = rig.journal().cursor()

  for (let i = 0; i < 4; i++) {
    rig.host.wakeQueuedMessages(sessionId)
    await rig.host.currentWork(sessionId)
  }
  expect(rig.journal().cursor()).toEqual(before)
  expect(await rig.drafts()).toEqual([{ messageId: send.id, state: 'waiting' }])
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  expect(rig.closeSession).not.toHaveBeenCalled()
  await turn('completed')
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  const follow = await rig.handoff(send.id)
  expect(follow).toMatchObject({ ownerBotId: 'helper', queuedMessageId: send.id })
  expect(follow?.steerIntoTurnItemId).toBeUndefined()
  expect(rig.starts).toHaveBeenCalledTimes(2)
  await rig.settleAccepted(follow!.clientMessageId, 'second')
  rig.host.wakeQueuedMessages(sessionId)
  await rig.host.currentWork(sessionId)
  expect(
    (await rig.journal().reads.input({ kind: 'linked-to', messageId: send.id })).submissions
  ).toMatchObject([{ dispatchState: 'accepted' }])
  expect(rig.dispatch).toHaveBeenCalledTimes(2)
  expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBeNull()
})

it('returns an unsent reconnect card once, even across drain wakes and recovery', async () => {
  const { binding, turn, refresh } = await setup('helper', 'queue')
  const send = rig.send('Retry after reconnect', undefined, binding)
  await send.result
  refresh('reconnect')
  await turn('completed')
  await eventually(async () =>
    expect(await rig.drafts()).toEqual([{ messageId: send.id, state: 'returned' }])
  )
  const before = rig.journal().cursor()
  for (let i = 0; i < 4; i++) {
    rig.host.wakeQueuedMessages(sessionId)
    await rig.host.currentWork(sessionId)
  }
  expect(rig.journal().cursor()).toEqual(before)
  expect(await rig.handoff(send.id)).toMatchObject({
    dispatchState: 'rejected',
    rejection: { kind: 'brokerReconnect', neverReachedAgent: true }
  })
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  await rig.crashRestartHostFromDisk()
  await rig.host.history({ sessionId, direction: 'tail' })
  expect(await rig.drafts()).toEqual([{ messageId: send.id, state: 'returned' }])
})

it('keeps a parked owner message behind a personal Stop', async () => {
  const { binding, refresh } = await setup('helper', 'inject')
  refresh('replace')
  const send = rig.send('Hold this until I resume', undefined, binding)
  await send.result
  expect(await rig.stop()).toMatchObject({ ok: true })
  refresh(undefined)
  rig.host.wakeQueuedMessages(sessionId)
  await eventually(async () => expect(await rig.queuePause()).toMatchObject({ reason: 'stopped' }))
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
  expect(await rig.drafts()).toEqual([{ messageId: send.id, state: 'waiting' }])
})
