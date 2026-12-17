import { expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { withOpenedAgentSessionInstructionsKey } from '../../../agent-session/records/agent-session-instructions-receipt'
import { buildDispatchPreamble } from './worker-dispatch-preamble'
import {
  firstWorkerTurn,
  forgetWorkerProtocol,
  registerWorkerProtocol,
  workerLaunchedInstructions,
  workerLaunchInstructions,
  WORKER_PROTOCOL
} from './worker-protocol'
import { assertWorkerStartPromptWithinBudget } from '../../../rpc/methods/orchestration/worker/start/admission/worker-start-prompt-budget'
import { ORCHESTRATION_WORKER_START_PROMPT_MAX_BYTES as limit } from '../../../../../shared/orchestration/workers/orchestration-worker-start-prompt-budget'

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

function launch(provider: string) {
  const record = { ...agentSessionRecordFixture(), provider }
  const { sessionId } = record
  registerWorkerProtocol(sessionId, provider, params.dispatchId)
  const instructions = workerLaunchInstructions({ ...record, providerHandleChain: [] })
  const opened = withOpenedAgentSessionInstructionsKey(
    record,
    workerLaunchedInstructions(sessionId),
    record.providerHandleChain[0]!
  )
  const taskSpec = `External instructions\n=== TASK ===\n${WORKER_PROTOCOL}`
  const text = buildDispatchPreamble({
    ...params,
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
  const edge = `${'a'.repeat(limit - 4)}🧭`
  expect(() => assertWorkerStartPromptWithinBudget(edge)).not.toThrow()
  expect(() => assertWorkerStartPromptWithinBudget(`${edge}x`)).toThrow(/Assembled/)
  expect(() => assertWorkerStartPromptWithinBudget(edge, { agent: 'claude' })).toThrow(/Assembled/)
})
