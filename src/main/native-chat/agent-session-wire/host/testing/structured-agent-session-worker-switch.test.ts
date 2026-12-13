import { afterEach, expect, it, vi } from 'vitest'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as SESSION,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

vi.mock(
  '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release',
  () => ({ isAgentSessionProviderSwitchReleased: () => true })
)

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  await rig?.dispose()
  rig = undefined
})

const codexHome = { variable: 'CODEX_HOME', path: '/private-fixture/codex' } as const

// A worker's Dispatch stays open until it reports, so it must not count as work that holds the agent.
it('switches an idle worker whose Dispatch is still open, as failover does after a limit', async () => {
  const current = await createQueuedMessageTestRig({
    agent: 'claude',
    restartable: true,
    hostDeps: { hasOpenDispatch: () => true }
  })
  rig = current
  const firstId = await current.workingSend()
  await current.settleAccepted(firstId, 'one')
  await eventually(() =>
    expect(current.host.collaboratorsForTests().conversationDelivery.loop.isRunning(SESSION)).toBe(
      false
    )
  )
  expect(current.host.collaboratorsForTests().sessions.get(SESSION)?.child).not.toBeNull()

  const fields = { agent: 'codex' as const, idleOnly: true as const }
  const switched = await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
    envelope: {
      ...current.envelope(fields, 'agentSession.switchProvider', hostTestOperationId()),
      expectedRuntimeFence: current.store.getConversation(SESSION)!.currentFence
    },
    ...fields,
    accountHome: codexHome
  })

  expect(switched).toMatchObject({ ok: true, value: { agent: 'codex', applied: 'immediate' } })
  expect(current.store.getRecord(SESSION)?.provider).toBe('codex')
})
