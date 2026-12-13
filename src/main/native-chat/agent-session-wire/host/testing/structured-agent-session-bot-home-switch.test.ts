import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { requestStructuredAgentSessionSwitch } from '../../../../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request'
import { switchProviderFields } from '../../operations/structured-agent-session-idle-switch'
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
vi.mock('../../../../runtime/agent-session/launch/structured-agent-availability', () => ({
  structuredAgentChatProgramInstalled: async () => true
}))

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  await rig?.dispose()
  rig = undefined
})

const codexHome = { variable: 'CODEX_HOME', path: '/private-fixture/codex' } as const

type Busy = 'after-turn' | 'stop' | undefined

function homeSwitch(current: QueuedMessageTestRig, agent: 'claude' | 'codex', whenBusy: Busy) {
  const request = { agent, idleOnly: true as const, ...(whenBusy ? { whenBusy } : {}) }
  return {
    ...request,
    envelope: {
      ...current.envelope(
        switchProviderFields(request),
        'agentSession.switchProvider',
        hostTestOperationId()
      ),
      expectedRuntimeFence: current.store.getConversation(SESSION)!.currentFence
    }
  }
}

async function switchDividers(current: QueuedMessageTestRig) {
  const page = await current.host.history({ sessionId: SESSION, direction: 'tail' })
  if (!page.ok) {
    throw new Error('history refused')
  }
  return page.page.items.filter(
    (item) =>
      item.body.kind === 'status' &&
      item.body.presentation === AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION
  )
}

describe('a Bot Home switching runtime in place', () => {
  it('refuses a busy idle-only switch, but stages it behind the turn when the Home asks to wait', async () => {
    const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
    rig = current
    const runningId = await current.workingSend()

    const refused = await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      ...homeSwitch(current, 'codex', undefined),
      accountHome: codexHome
    })
    expect(refused).toMatchObject({ ok: false })
    expect(current.store.getRecord(SESSION)?.pendingProviderSwitch).toBeUndefined()

    const staged = await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      ...homeSwitch(current, 'codex', 'after-turn'),
      accountHome: codexHome
    })
    expect(staged).toMatchObject({ ok: true, value: { agent: 'codex', applied: 'pending' } })
    expect(current.store.getRecord(SESSION)?.provider).toBe('claude')

    await current.settleAccepted(runningId, 'one')
    await eventually(() => expect(current.store.getRecord(SESSION)?.provider).toBe('codex'))
    expect(current.store.getRecord(SESSION)?.pendingProviderSwitch).toBeUndefined()
    // One chat, one divider: the Home keeps its address and transcript through the switch.
    expect(current.store.getConversation(SESSION)?.sessionId).toBe(SESSION)
    expect(await switchDividers(current)).toHaveLength(1)
  })

  it('runs a message queued behind the turn once, on the new agent and after the one divider', async () => {
    const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
    rig = current
    const runningId = await current.workingSend()
    await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      ...homeSwitch(current, 'codex', 'after-turn'),
      accountHome: codexHome
    })
    const fence = current.store.getConversation(SESSION)!.currentFence
    expect(
      await current.send('Queued behind the switch', undefined, { fence }).result
    ).toMatchObject({ ok: true })
    const dispatchedBefore = current.dispatch.mock.calls.length
    expect(await current.drafts()).toHaveLength(1)

    await current.settleAccepted(runningId, 'one')
    await eventually(() => expect(current.dispatch.mock.calls.length).toBe(dispatchedBefore + 1))

    expect(current.dispatch.mock.calls.length).toBe(dispatchedBefore + 1)
    expect(current.store.getRecord(SESSION)?.provider).toBe('codex')
    expect(await current.drafts()).toHaveLength(0)
    expect(await switchDividers(current)).toHaveLength(1)
  })

  it('cancels a staged switch when the Home asks for its running agent again', async () => {
    const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
    rig = current
    await current.workingSend()
    await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      ...homeSwitch(current, 'codex', 'after-turn'),
      accountHome: codexHome
    })
    expect(current.store.getRecord(SESSION)?.pendingProviderSwitch?.provider).toBe('codex')

    const cancelled = await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      ...homeSwitch(current, 'claude', 'after-turn'),
      accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/private-fixture/claude' }
    })
    expect(cancelled).toMatchObject({ ok: true })
    expect(current.store.getRecord(SESSION)?.pendingProviderSwitch).toBeUndefined()
    expect(current.store.getRecord(SESSION)?.provider).toBe('claude')
  })

  it('stops the running turn only after the switch is staged, then commits on its end', async () => {
    const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
    rig = current
    await current.workingSend()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the request reads only the account-home resolver from the runtime.
    const runtime = { resolveStructuredAgentAccountHome: async () => codexHome } as never

    const switched = await requestStructuredAgentSessionSwitch(
      runtime,
      current.host,
      QUEUED_RIG_CALLER,
      homeSwitch(current, 'codex', 'stop')
    )

    expect(switched).toMatchObject({ ok: true, value: { agent: 'codex', applied: 'pending' } })
    await eventually(() => expect(current.store.getRecord(SESSION)?.provider).toBe('codex'))
    expect(current.store.getRecord(SESSION)?.pendingProviderSwitch).toBeUndefined()
    expect(await switchDividers(current)).toHaveLength(1)
  })
})
