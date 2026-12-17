import { exitChild } from './structured-agent-session-leftover-settlement.test-fixture'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionImmediatePermission } from '../../options/structured-agent-session-launch-permission'
import { snapshotCoordinatorChatPermission } from '../../../../runtime/rpc/methods/orchestration/worker/start/worker-chat-permission'
import { setStructuredAgentSessionHost } from '../structured-agent-session-registry'
import { afterEach, expect, it, vi } from 'vitest'
import { agentSessionRefusalNotice } from '../../../../../shared/agent-session/failures/agent-session-refusal-notice'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import { HOST_TEST_SESSION as SESSION } from './structured-agent-session-host-test-data.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

const gate = vi.hoisted(() => ({ released: true }))
vi.mock(
  '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release',
  () => ({ isAgentSessionProviderSwitchReleased: () => gate.released })
)

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  setStructuredAgentSessionHost(null)
  gate.released = true
  await rig?.dispose()
  rig = undefined
})

const codexHome = { variable: 'CODEX_HOME', path: '/private-fixture/codex' } as const

async function switchingRig(
  resolveSwitchAccountHome: (...args: unknown[]) => Promise<typeof codexHome> = async () =>
    codexHome
): Promise<QueuedMessageTestRig> {
  rig = await createQueuedMessageTestRig({
    agent: 'claude',
    restartable: true,
    hostDeps: { isProviderSwitchReleased: () => gate.released, resolveSwitchAccountHome }
  })
  return rig
}

async function rigOn(permissionMode: string): Promise<QueuedMessageTestRig> {
  const current = await switchingRig()
  await current.store.replaceSessionOptions({
    sessionId: SESSION,
    fence: current.store.getConversation(SESSION)!.currentFence,
    permissionMode,
    now: 1_700_000_000_000
  })
  return current
}

it.each(['full-access', 'own'])(
  'never lets a queued pick for %s widen what the chat may do',
  async (picked) => {
    const current = await rigOn('ask')
    const running = await current.workingSend()
    const sent = current.send('Codex, wider', 'queue-if-active', {
      targetSelection: { agent: 'codex', permissionMode: picked }
    })
    expect(await sent.result).toMatchObject({ ok: true })
    await current.settleAccepted(running, 'running')
    await eventually(() => expect(current.store.getRecord(SESSION)?.provider).toBe('codex'))
    expect(current.store.getRecord(SESSION)?.permissionMode).toBe('ask')
  }
)

it("runs each picked card with its own pick's model, never the outgoing agent's", async () => {
  const current = await switchingRig()
  const running = await current.workingSend()
  const outgoing = { model: 'claude-opus-4-8', effort: 'max' }
  for (const [text, model] of [
    ['First on Codex', 'gpt-6.2-sol'],
    ['Second on Codex', 'gpt-6.1-sol']
  ] as const) {
    // An over-long effort drops only itself, never the valid model beside it.
    const queued = current.send(text, 'queue-if-active', {
      carried: outgoing,
      targetSelection: { agent: 'codex', options: { model, effort: 'x'.repeat(65) } }
    })
    expect(await queued.result).toMatchObject({ ok: true })
  }
  await current.settleAccepted(running, 'running')
  await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(2))
  expect(current.dispatch.mock.calls[1]![0].executionOptions?.model).toBe('gpt-6.2-sol')

  await current.settleAccepted(current.dispatch.mock.calls[1]![0].clientMessageId, 'first-codex')
  await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(3))
  expect(current.store.getRecord(SESSION)?.provider).toBe('codex')
  expect(current.dispatch.mock.calls[2]![0].executionOptions?.model).toBe('gpt-6.1-sol')
  expect(current.dispatch.mock.calls[2]![0].executionOptions?.effort).not.toBe('max')
})

it('resolves the target account under the permission mode the switch commits', async () => {
  const resolve = vi.fn(async () => codexHome)
  const current = await switchingRig(resolve)
  const first = await current.workingSend()
  await current.settleAccepted(first, 'first')

  const sent = current.send('Ask first on Codex', undefined, {
    targetSelection: { agent: 'codex', permissionMode: 'ask' }
  })
  expect(await sent.result).toMatchObject({ ok: true })
  await eventually(() => expect(current.store.getRecord(SESSION)?.provider).toBe('codex'))
  expect(resolve).toHaveBeenCalledWith(
    'codex',
    expect.anything(),
    current.store.getRecord(SESSION)?.permissionMode
  )
})

// Composed on Opus, then picked Sonnet for the same agent while switching was on.
async function queueSonnetPick(released = true) {
  const current = await switchingRig()
  const running = await current.workingSend()
  gate.released = released
  const queued = await current.send('Picked Sonnet', 'queue-if-active', {
    carried: { model: 'claude-opus-4-8' },
    targetSelection: { agent: 'claude', options: { model: 'claude-sonnet-5-5' } }
  }).result
  if (!queued.ok || !('queued' in queued.value)) {
    throw new Error('expected the pick to queue')
  }
  return { current, running, messageId: queued.value.queued.messageId }
}

it.each([
  [true, 'claude-sonnet-5-5'],
  [false, 'claude-sonnet-5-5']
])('runs a queued pick with switching on=%s on %s', async (released, model) => {
  const { current, running } = await queueSonnetPick(released)
  gate.released = released
  await current.settleAccepted(running, 'running')
  await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(2))
  expect(current.dispatch.mock.calls[1]![0].executionOptions?.model).toBe(model)
})

it.each([
  [true, 'claude-sonnet-5-5'],
  [false, 'claude-sonnet-5-5']
])('sends a queued pick now with switching on=%s on %s', async (released, model) => {
  const { current, messageId } = await queueSonnetPick(released)
  expect(await current.stop()).toMatchObject({ ok: true })
  gate.released = released
  const before = current.dispatch.mock.calls.length
  expect(await current.sendNow(messageId)).toMatchObject({ ok: true })
  await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(before + 1))
  expect(current.dispatch.mock.calls[before]![0].executionOptions?.model).toBe(model)
})

it("sends a card picked for another agent now on that agent, with the pick's options", async () => {
  const current = await switchingRig()
  const running = await current.workingSend()
  const queued = await current.send('For Codex', 'queue-if-active', {
    carried: { model: 'claude-opus-4-8' },
    targetSelection: { agent: 'codex', options: { model: 'gpt-6.1-sol' } }
  }).result
  if (!queued.ok || !('queued' in queued.value)) {
    throw new Error('expected the pick to queue')
  }
  expect(await current.stop()).toMatchObject({ ok: true })
  const before = current.dispatch.mock.calls.length
  expect(await current.sendNow(queued.value.queued.messageId)).toMatchObject({ ok: true })
  await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(before + 1))
  expect(current.dispatch.mock.calls[before]![0].executionOptions?.model).toBe('gpt-6.1-sol')
  expect(current.store.getRecord(SESSION)?.provider).toBe('codex')
  expect(running).toBeDefined()
})

it('refuses a pick that would drop the approvals the chat asks for, in words the composer shows', async () => {
  const current = await rigOn('ask')
  const sent = current.send('On Pi', undefined, { targetSelection: { agent: 'pi' } })
  const result = await sent.result
  expect(result).toMatchObject({
    ok: false,
    refusal: { details: { reason: 'pickDropsApprovals' } }
  })
  expect(!result.ok && agentSessionRefusalNotice(result.refusal, 'send')).toBe(
    "That agent can't ask before it acts, and this chat asks for approval, so the chat stays on its agent. Your message was not sent."
  )
  expect(current.store.getRecord(SESSION)?.provider).toBe('claude')
  expect(current.dispatch.mock.calls).toHaveLength(0)
})

it('refuses a pick to an agent that never asks from a chat with no saved mode, which asks', async () => {
  const current = await switchingRig()
  expect(current.store.getRecord(SESSION)?.permissionMode).toBeUndefined()
  const sent = current.send('On Pi', undefined, { targetSelection: { agent: 'pi' } })
  expect(await sent.result).toMatchObject({ ok: false })
  expect(current.store.getRecord(SESSION)?.provider).toBe('claude')
})

it.each([undefined, 'ask', 'full-access'] as const)(
  'retains the admission ceiling after restart for an Ask chat and picked mode %s',
  async (pick) => {
    const current = await rigOn('ask')
    const running = await current.workingSend()
    const sent = await current.send(
      'Limited fixture',
      'queue-if-active',
      pick ? { targetSelection: { agent: 'claude', permissionMode: pick } } : undefined
    ).result
    if (!sent.ok || !('queued' in sent.value)) {
      throw new Error('expected an admitted queued card')
    }
    const { messageId } = sent.value.queued
    const get = async () =>
      (await current.host.conversation(SESSION)).journal.queuedMessages.get(messageId)
    expect((await get())?.body.queuedPermissionCeiling).toBe('ask')
    await current.crashRestartHostFromDisk()
    expect((await get())?.body.queuedPermissionCeiling).toBe('ask')
    const record = current.store.getRecord(SESSION)!
    await current.store.replaceSessionOptions({
      sessionId: SESSION,
      fence: record.lease.runtimeFence,
      permissionMode: 'full-access',
      now: 1_700_000_000_001
    })
    expect(current.store.getRecord(SESSION)?.permissionMode).toBe('full-access')
    expect(running).toBeDefined()
  }
)

async function limitedTurn(agent: 'claude' | 'codex' = 'claude', released = true, unknown = false) {
  const current = await rigOn('full-access')
  const { host, store, dispatch } = current
  const running = await current.workingSend()
  gate.released = released
  const sent = current.send('Keep this message limited', 'queue-if-active', {
    targetSelection: { agent, permissionMode: 'ask' }
  })
  expect(await sent.result).toMatchObject({ ok: true, value: { queued: {} } })
  if (unknown) {
    dispatch.mockResolvedValueOnce({ state: 'unknown', reason: 'Acknowledgement lost' })
  }
  await current.settleAccepted(running, 'running')
  await eventually(() => expect(dispatch).toHaveBeenCalledTimes(2))
  const id = dispatch.mock.calls[1]![0].clientMessageId
  const journal = current.journal()
  const fence = store.getRecord(SESSION)!.lease.runtimeFence
  const read = () => structuredAgentSessionImmediatePermission(host.deps, store.getRecord(SESSION)!)
  const turn = (state: 'running' | 'completed') =>
    journal.appendItem(
      { provider: 'claude', sessionId: SESSION, uuid: 'bounded' },
      {
        kind: 'turn',
        turnId: 'bounded',
        userItemId: agentJournalSubmissionKey(id),
        state,
        ...(state === 'completed' ? { outcome: 'success' as const, completedAt: Date.now() } : {})
      },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  expect(store.getRecord(SESSION)?.permissionMode).toBe('full-access')
  expect(host.reads.childLaunchPermissionMode(SESSION)).toBe('ask')
  return { current, id, journal, read, turn, fence }
}

it.each([
  [true, 'claude'],
  [false, 'claude'],
  [true, 'codex']
] as const)(
  'preserves a queued Ask pick with switching on=%s and target %s',
  async (released, agent) => {
    const { current, id, turn, fence } = await limitedTurn(agent, released)
    await current.settleAccepted(id, 'limited')
    await turn('completed')
    await current.workingSend({ fence })
    expect(current.host.reads.childLaunchPermissionMode(SESSION)).toBe('full-access')
  }
)

it.each(['accepted first', 'running first', 'steer before running'])(
  'keeps Ask until completion across late rejection and an uncapped steer (%s)',
  async (order) => {
    const { current, id, journal, read, turn, fence } = await limitedTurn()
    setStructuredAgentSessionHost(current.host)
    if (order === 'running first') {
      await turn('running')
    }
    await current.settleAccepted(id, 'bounded')
    expect(read()).toBe('ask')
    if (order === 'accepted first') {
      await turn('running')
    }
    const steer = current.send('Uncapped steer', undefined, { fence })
    expect(await steer.result).toMatchObject({ ok: true })
    await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(3))
    const joined = current.dispatch.mock.calls[2]![0].clientMessageId
    expect((await journal.reads.submissionBody(joined))?.queuedPermissionCeiling).toBeUndefined()
    if (order === 'steer before running') {
      await turn('running')
    }
    expect(read()).toBe('ask')
    await current.settleRejected(id, 'Stale opener rejection')
    expect((await current.submission(id))?.dispatchState).toBe('accepted')
    expect(read()).toBe('ask')
    await current.settleRejected(joined, 'Steer rejected')
    expect(read()).toBe('ask')
    await turn('completed')
    expect(read()).toBe('full-access')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this snapshot reads only the session id of a local caller.
    const caller = { sessionId: SESSION } as never
    await eventually(() =>
      expect(snapshotCoordinatorChatPermission(caller)?.mode).toBe('full-access')
    )
  }
)

it.each(['accepted', 'unknown'])(
  'releases a limited %s handover on child death before the first turn row',
  async (state) => {
    const { current, id, journal, read } =
      state === 'accepted' ? await limitedTurn() : await limitedTurn('claude', true, true)
    if (state === 'accepted') {
      await current.settleAccepted(id, 'accepted-without-turn')
    } else {
      await eventually(async () =>
        expect((await current.submission(id))?.dispatchState).toBe('unknown')
      )
      expect((await current.submission(id))?.recovered).not.toBe(true)
    }
    expect(read()).toBe('ask')
    await exitChild(current)
    expect(read()).toBe('full-access')
    expect(await current.submission(id)).toMatchObject(
      state === 'accepted'
        ? { dispatchState: 'accepted' }
        : { dispatchState: 'unknown', recovered: true }
    )
    await current.workingSend({ fence: current.store.getRecord(SESSION)!.lease.runtimeFence })
    expect(current.journal()).toBe(journal)
    expect(current.host.reads.childLaunchPermissionMode(SESSION)).toBe('full-access')
  }
)
