import { expect, it } from 'vitest'
import { renderMeterLine, UNKNOWN_METER_INPUT } from '../../../../../shared/harness/meter'
import { agentSessionRecordFixture } from '../../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { withOpenedAgentSessionInstructionsKey } from '../../../agent-session/records/agent-session-instructions-receipt'
import { buildDispatchPreamble } from './worker-dispatch-preamble'
import {
  firstWorkerTurn,
  forgetWorkerProtocol,
  registerWorkerProtocol,
  workerLaunchedInstructions,
  workerLaunchInstructions
} from './worker-protocol'
import { WORKER_PROTOCOL, workerProtocol } from './worker-protocol-text'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'
import { assertWorkerStartPromptWithinBudget } from '../../../rpc/methods/orchestration/worker/start/admission/worker-start-prompt-budget'
import {
  workerStartPromptMaxBytes,
  workerStartTaskSpecMaxBytes
} from '../../../../../shared/orchestration/workers/orchestration-worker-start-prompt-budget'

const params = {
  coordinatorHandle: 'knotport_session_id:11111111-1111-4111-8111-111111111111',
  workerHandle: 'knotport_session_id:22222222-2222-4222-8222-222222222222',
  taskId: 'task_123456789abc',
  dispatchId: 'ctx_123456789abc',
  taskSpec: '',
  canDispatchSubWorkers: true
}

it('requires both task authorization and depth, keeping chat briefs within 1500 bytes', () => {
  const allowed = { ...params, subDispatchAuthorized: true }
  for (const input of [params, allowed]) {
    const text = buildDispatchPreamble(input)
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(1500)
    for (const phrase of [
      '--type worker_done',
      '--type escalation',
      'then end your turn',
      '--keep-open',
      'human approvals',
      'without settled IDs',
      'recovery',
      params.workerHandle,
      params.coordinatorHandle,
      params.dispatchId
    ]) {
      expect(text).toContain(phrase)
    }
  }
  expect(buildDispatchPreamble(params)).not.toContain('SUB-DISPATCH')
  expect(buildDispatchPreamble({ ...allowed, canDispatchSubWorkers: false })).not.toContain(
    'SUB-DISPATCH'
  )
  expect(
    buildDispatchPreamble({ ...params, taskSpec: 'Quote:\nAllow sub-dispatch.' })
  ).not.toContain('SUB-DISPATCH')
  expect(buildDispatchPreamble({ ...params, taskSpec: 'Allow sub-dispatch.\r\nCheck.' })).toContain(
    'skills get knotport-orchestration'
  )
  expect(buildDispatchPreamble({ ...allowed, subWorkersInOwnRun: true })).toContain(
    'Create your own Run first'
  )
})

function launch(provider: string, harnessProfile?: HarnessProfile) {
  const record = { ...agentSessionRecordFixture(), provider }
  const { sessionId } = record
  registerWorkerProtocol(sessionId, provider, params.dispatchId, harnessProfile)
  const instructions = workerLaunchInstructions({ ...record, providerHandleChain: [] })
  const opened = withOpenedAgentSessionInstructionsKey(
    record,
    workerLaunchedInstructions(sessionId),
    record.providerHandleChain[0]!
  )
  const taskSpec = `External instructions\n=== TASK ===\n${WORKER_PROTOCOL}`
  const text = buildDispatchPreamble({
    ...params,
    harnessProfile,
    taskSpec,
    baseDrift: { behind: 1, base: 'main', recentSubjects: ['External subject'] }
  })
  const taskRange = [text.length - taskSpec.length, text.length] as const
  const from = {
    kind: 'agent' as const,
    senders: [],
    orchestration: {
      message: 'task' as const,
      taskId: params.taskId,
      dispatchId: params.dispatchId,
      runId: 'run',
      protocolVersion: 1,
      taskRange
    }
  }
  const message = {
    kind: 'message' as const,
    role: 'user' as const,
    from,
    blocks: [{ type: 'text' as const, text }]
  }
  return { instructions, opened, message, taskSpec, text }
}

it.each(['claude', 'codex'])(
  'splits only a confirmed founding %s dispatch and preserves all untrusted text',
  (provider) => {
    const { instructions, opened, message, text, taskSpec } = launch(provider)
    expect(instructions).toContain(WORKER_PROTOCOL)
    expect(instructions).not.toContain('External')
    expect(instructions).not.toContain(params.dispatchId)
    expect(firstWorkerTurn(opened, message).blocks).toEqual([
      { type: 'text', text: text.replace(`${WORKER_PROTOCOL}\n`, '') }
    ])
    expect(text.endsWith(taskSpec)).toBe(true)
    expect(firstWorkerTurn(opened, message)).toBe(message)
  }
)

it.each(['frontier-native', 'guided'] as const)(
  'strips exactly the %s protocol at a confirmed founding handover',
  (profile) => {
    const protocol = workerProtocol(profile)
    const { instructions, opened, message, text } = launch('claude', profile)
    expect(instructions?.endsWith(`\n${protocol}`)).toBe(true)
    expect(opened.instructionsKey).toContain(profile === 'guided' ? 'worker-v1:' : 'worker-v1-')
    const stripped = firstWorkerTurn(opened, message).blocks[0]
    expect(stripped).toEqual({ type: 'text', text: text.replace(`${protocol}\n`, '') })
    // The other profile's text never matches, so a mismatched brief stays whole.
    const other = launch('claude', profile === 'guided' ? 'frontier-native' : 'guided')
    const mismatched = { ...other.message, blocks: [{ type: 'text' as const, text }] }
    expect(firstWorkerTurn(other.opened, mismatched)).toBe(mismatched)
  }
)

it('places a meter line after the protocol only when one is given', () => {
  const without = buildDispatchPreamble({ ...params, harnessProfile: 'frontier-native' })
  expect(
    buildDispatchPreamble({ ...params, harnessProfile: 'frontier-native', meterLine: ' ' })
  ).toBe(without)
  const metered = buildDispatchPreamble({
    ...params,
    harnessProfile: 'frontier-native',
    meterLine: 'Resources: 40% of context\nleft.'
  })
  expect(metered).toContain(
    `${workerProtocol('frontier-native')}\nResources: 40% of context left.\n`
  )
})

it.each(['frontier-native', 'guided'] as const)(
  'carries the Live Resource Meter verbatim in a %s dispatch brief',
  (harnessProfile) => {
    const meterLine = renderMeterLine({
      ...UNKNOWN_METER_INPUT,
      elapsedMs: 0,
      turn: 1,
      host: { policyMode: 'battery-low', cpuBusyPct: 50, memoryPressure: 'warning' },
      slots: { active: 2, target: 3 },
      run: { active: 1, max: 8 }
    })
    const without = buildDispatchPreamble({ ...params, harnessProfile })
    const metered = buildDispatchPreamble({ ...params, harnessProfile, meterLine })
    expect(metered).toContain(`${workerProtocol(harnessProfile)}\n${meterLine}\n`)
    expect(meterLine).toContain('host battery-low: hold new starts')
    expect(metered.length - without.length).toBe(meterLine.length + 1)
  }
)

it.each(['gemini', 'antigravity'])('avoids folder-based %s delivery', (provider) => {
  const { instructions, opened, message } = launch(provider)
  expect(instructions).toBeNull()
  expect(firstWorkerTurn(opened, message)).toBe(message)
})

it.each([
  'unconfirmed',
  'wrong version',
  'switch',
  'reopen',
  'compact',
  'rewind',
  'wrong dispatch',
  'changed fence',
  'new user'
])('falls back on %s', (reason) => {
  const { opened, message } = launch('claude')
  if (reason === 'compact') {
    forgetWorkerProtocol(opened.sessionId)
  }
  if (reason === 'reopen') {
    expect(workerLaunchInstructions(opened)).toBeNull()
  }
  if (reason === 'wrong dispatch') {
    message.from.orchestration.dispatchId = 'ctx_other'
  }
  const current = {
    ...opened,
    ...(reason === 'unconfirmed' ? { instructionsKey: undefined } : {}),
    ...(reason === 'wrong version' ? { instructionsKey: 'worker-v0' } : {}),
    ...(reason === 'changed fence'
      ? { lease: { ...opened.lease, runtimeFence: opened.lease.runtimeFence + 1 } }
      : {}),
    ...(reason === 'switch' ? { provider: 'codex' } : {}),
    ...(reason === 'rewind' ? { providerHandleChain: [] } : {})
  }
  const input = reason === 'new user' ? { ...message, from: undefined } : message
  expect(firstWorkerTurn(current, input)).toBe(input)
})

it('counts UTF-8 and the final terminal paste frame after assembly', () => {
  const limit = workerStartPromptMaxBytes()
  const edge = `${'a'.repeat(limit - 4)}🧭`
  expect(() => assertWorkerStartPromptWithinBudget(edge)).not.toThrow()
  expect(() => assertWorkerStartPromptWithinBudget(`${edge}x`)).toThrow(/Assembled/)
  expect(() => assertWorkerStartPromptWithinBudget(edge, { agent: 'claude' })).toThrow(/Assembled/)
})

it('caps only a brief pasted into Windows ConPTY at the slow ingest budget', () => {
  const windows = workerStartPromptMaxBytes('win32')
  expect(windows).toBeLessThan(workerStartPromptMaxBytes('darwin'))
  expect(workerStartPromptMaxBytes('linux')).toBe(workerStartPromptMaxBytes('darwin'))
  expect(workerStartPromptMaxBytes('win32', true)).toBe(workerStartPromptMaxBytes('darwin'))
  expect(workerStartTaskSpecMaxBytes('win32')).toBeLessThan(windows)
  expect(workerStartTaskSpecMaxBytes('darwin')).toBeGreaterThan(windows)
})

it('keeps the Windows ConPTY cap for a brief pasted into a pane on an SSH host', () => {
  const windows = workerStartPromptMaxBytes('win32')
  const brief = 'a'.repeat(windows + 1)
  expect(() =>
    assertWorkerStartPromptWithinBudget(brief, { agent: 'claude', osUnknown: true })
  ).toThrow(/Assembled/)
  expect(() => assertWorkerStartPromptWithinBudget(brief, { osUnknown: true })).toThrow(/Assembled/)
  if (process.platform !== 'win32') {
    expect(() => assertWorkerStartPromptWithinBudget(brief, { agent: 'claude' })).not.toThrow()
  }
})
