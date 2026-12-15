import { expect, it } from 'vitest'
import { HOST_TEST_SESSION as sessionId } from './structured-agent-session-host-test-data.test-fixture'
import { createQueuedMessageTestRig } from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

it('dispatches the scoped effort captured in SQLite after the chat preference changes', async () => {
  const home = { variable: 'CODEX_HOME', path: '/private-fixture/scoped-codex' } as const
  const rig = await createQueuedMessageTestRig({ attach: { accountHome: home } })
  try {
    const pick = async (key: string, value: string): Promise<void> => {
      const record = rig.store.getRecord(sessionId)
      expect(record).toBeDefined()
      await rig.store.updateRecord(sessionId, {
        kind: 'pick-option',
        args: {
          sessionId,
          fence: record!.lease.runtimeFence,
          models: undefined,
          key,
          value,
          now: record!.updatedAt + 1
        }
      })
    }
    await pick('model', 'gpt-6.2-sol')
    await pick('effort', 'low')
    const running = await rig.workingSend()
    const discarded = rig.send('withdraw this', 'queue-if-active')
    const kept = rig.send('run with selected effort', 'queue-if-active', {
      carried: { model: 'gpt-6.2-sol', effort: 'low' }
    })
    expect(await discarded.result).toMatchObject({ ok: true, value: { queued: {} } })
    expect(await kept.result).toMatchObject({ ok: true, value: { queued: {} } })
    expect(await rig.deleteQueued(discarded.id)).toMatchObject({ ok: true })
    const stored = (await rig.journal().queuedMessages.get(kept.id))?.options
    expect(stored).toMatchObject({
      model: 'gpt-6.2-sol',
      codexEffortChoice: expect.any(String)
    })
    expect(stored).not.toHaveProperty('effort')
    await pick('effort', 'medium')
    await rig.settleAccepted(running, 'initial')
    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
    expect(rig.dispatch.mock.calls[1]?.[0]).toMatchObject({
      executionOptions: { model: 'gpt-6.2-sol', effort: 'low' },
      codexEffort: { model: 'gpt-6.2-sol', effort: 'low' }
    })
    expect(rig.dispatch.mock.calls[1]?.[0].executionOptions).not.toHaveProperty('codexEffortChoice')
  } finally {
    await rig.dispose()
  }
})
