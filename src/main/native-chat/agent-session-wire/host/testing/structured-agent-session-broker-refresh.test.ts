import { it, expect, vi, afterEach } from 'vitest'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as sessionId,
  HOST_TEST_NOW as now
} from './structured-agent-session-host-test-data.test-fixture'
import { childRecord } from '../../recovery/testing/structured-agent-session-restart-resume.test-fixture'
import { admitStructuredAgentSessionInput } from '../../delivery/structured-agent-session-input-admission'
import { awaitToolsRefresh } from '../../delivery/structured-agent-session-delivery-loop-deps'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  vi.useRealTimers()
  await rig?.dispose()
  rig = undefined
})

it.each(['codex', 'claude'] as const)(
  'parks %s input until live work ends and lets a settled child wake the new binding',
  async (agent) => {
    let retained = false
    let stale = false
    let settled = false
    const write = vi.fn()
    const current = await createQueuedMessageTestRig({
      ...(agent === 'claude' ? { agent } : {}),
      restartable: true,
      hostDeps: {
        statusSink: {
          publish: () => {},
          forget: () => {},
          readChildWork: () =>
            settled
              ? [
                  childRecord({
                    id: 'finished',
                    kind: 'command',
                    state: 'done',
                    settledAt: now + 1000
                  })
                ]
              : []
        }
      },
      wrapAdapter: (adapter) => ({
        ...adapter,
        brokerRefresh: () => (stale ? 'replace' : undefined),
        holdsDispatch: () => retained,
        keptLaunchOutgrown: async (_, __, owes) => (stale ? !(await owes()) : undefined),
        acquire: async (input) => {
          if (stale) {
            expect(retained).toBe(false)
            stale = false
          }
          return adapter.acquire(input)
        }
      })
    })
    rig = current
    await current.settleAccepted(await current.workingSend(), 'first')
    await eventually(() =>
      expect(
        current.host.collaboratorsForTests().conversationDelivery.loop.isRunning(sessionId)
      ).toBe(false)
    )
    stale = true
    retained = true
    current.dispatch.mockImplementation(async (input) => {
      await admitStructuredAgentSessionInput(input.admitFreshInput, () => write(stale))
      return { state: 'admitted' }
    })
    const sent = current.send('Next independent task')
    await sent.result
    await eventually(() =>
      expect(
        current.host.collaboratorsForTests().conversationDelivery.loop.isRunning(sessionId)
      ).toBe(false)
    )
    expect((await current.submission(sent.id))?.handedOverAt).toBeUndefined()
    expect(current.closeSession).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    settled = true
    retained = false
    await eventually(() => expect(write).toHaveBeenCalledTimes(1))
    expect(write).toHaveBeenCalledWith(false)
    expect(current.starts).toHaveBeenCalledTimes(2)
  }
)

it('refuses input without stopping an agent whose background work is unknown', async () => {
  let stale = false
  const current = await createQueuedMessageTestRig({
    restartable: true,
    wrapAdapter: (adapter) => ({
      ...adapter,
      brokerRefresh: () => (stale ? 'reconnect' : undefined)
    })
  })
  rig = current
  await current.settleAccepted(await current.workingSend(), 'first')
  stale = true
  const sent = current.send('Do not steer the old connection')
  await sent.result
  await eventually(async () =>
    expect(await current.submission(sent.id)).toMatchObject({
      dispatchState: 'rejected',
      rejection: { kind: 'brokerReconnect', neverReachedAgent: true }
    })
  )
  expect(current.dispatch).toHaveBeenCalledTimes(1)
  expect(current.closeSession).not.toHaveBeenCalled()
})

it('bounds a replay wait without treating timeout as permission to write', async () => {
  vi.useFakeTimers()
  const pending = awaitToolsRefresh(async () => 'pending', undefined)
  await vi.advanceTimersByTimeAsync(31000)
  expect(await pending).toBe('pending')
})
