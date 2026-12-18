import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../../runtime/client'
import { RuntimeClientError } from '../../runtime/connection/types'
import { ORCHESTRATION_WORKER_LAUNCH_HANDLER } from './worker-launch-handler'

const start = ORCHESTRATION_WORKER_LAUNCH_HANDLER['orchestration worker-start']
const receipt = { taskId: 'task:1', dispatchId: 'dispatch:1', state: 'ready' }
const success = (result: unknown) => ({
  ok: true as const,
  id: 'call',
  result,
  _meta: { runtimeId: 'test' }
})
const client = new RuntimeClient('.', 1000, null, null)
const previous = process.exitCode
beforeEach(() => {
  process.exitCode = 0
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', '4a1f6c2e-8b3d-4e7a-9c15-0d2b6e8f1a37')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  process.exitCode = previous
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
function launch(flags = new Map<string, string | boolean>()) {
  flags.set('task', receipt.taskId)
  return start({ flags, cwd: '.', client, json: true })
}
it('keeps the injected session fast path to wake and start, with no extra timer', async () => {
  vi.useFakeTimers()
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValueOnce(success({ place: null }))
    .mockResolvedValueOnce(success(receipt))
  await launch()
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'connector.wakeReplyPlace',
    'orchestration.workerStart'
  ])
  expect(vi.getTimerCount()).toBe(0)
})
it.each([true, false])('aligns JSON warning and failure exits with full=%s', async (full) => {
  const flags = new Map<string, string | boolean>()
  if (full) {
    flags.set('full', true)
  }
  const call = vi.spyOn(client, 'call')
  for (const [state, turnStart, code] of [
    ['starting', undefined, 0],
    ['outcome_unknown', 'unobserved', 0],
    ['outcome_unknown', undefined, 1],
    ['failed', undefined, 1]
  ] as const) {
    process.exitCode = 2
    call
      .mockResolvedValueOnce(success({ place: null }))
      .mockResolvedValueOnce(success({ ...receipt, state, turnStart }))
    await launch(flags)
    expect(process.exitCode).toBe(code)
  }
})
it('preserves explicit keep-open failure after recovering a ready worker', async () => {
  const requestId = randomUUID()
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValueOnce(success({ place: null }))
    .mockRejectedValueOnce(
      new RuntimeClientError('runtime_timeout', 'lost', { orchestrationRequestId: requestId })
    )
    .mockResolvedValueOnce(
      success({ requestId, method: 'orchestration.workerStart', state: 'completed', receipt })
    )
    .mockResolvedValueOnce(success({ state: 'already_released' }))
  await launch(new Map([['keep-open', true]]))
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'connector.wakeReplyPlace',
    'orchestration.workerStart',
    'orchestration.requestShow',
    'orchestration.workerRetain'
  ])
  expect(process.exitCode).toBe(1)
})
it('does not treat a lookup as input verification or retain a timed out retry', async () => {
  const requestId = randomUUID()
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValueOnce(success({ place: null }))
    .mockRejectedValueOnce(
      new RuntimeClientError('runtime_timeout', 'lost', { orchestrationRequestId: requestId })
    )
    .mockResolvedValueOnce(
      success({ requestId, method: 'orchestration.workerStart', state: 'completed', receipt })
    )
  await expect(
    launch(
      new Map<string, string | boolean>([
        ['retry-request', requestId],
        ['keep-open', true],
        ['spec', 'changed input']
      ])
    )
  ).rejects.toMatchObject({
    code: 'runtime_timeout',
    data: {
      recovery: { receiptState: 'completed', launchState: 'ready', dispatchId: receipt.dispatchId }
    }
  })
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'connector.wakeReplyPlace',
    'orchestration.workerStart',
    'orchestration.requestShow'
  ])
  expect(call.mock.calls[1]?.[2]).toMatchObject({ orchestrationRequestId: requestId })
})

it('sends a skip decision for a new read-only review worktree', async () => {
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValueOnce(success({ place: null }))
    .mockResolvedValueOnce(success(receipt))
  await launch(
    new Map<string, string | boolean>([
      ['worktree', 'new-child'],
      ['read-only', true]
    ])
  )
  expect(call.mock.calls[1][1]).toMatchObject({ worktree: 'new-child', setup: 'skip' })
})
it('sends --harness-profile and --isolation for the Dispatch to record, and only when passed', async () => {
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValueOnce(success({ place: null }))
    .mockResolvedValueOnce(success(receipt))
    .mockResolvedValueOnce(success({ place: null }))
    .mockResolvedValueOnce(success(receipt))
  await launch(
    new Map([
      ['harness-profile', 'frontier-native'],
      ['isolation', 'verification']
    ])
  )
  await launch()
  const starts = call.mock.calls.filter(([method]) => method === 'orchestration.workerStart')
  expect(starts[0][1]).toMatchObject({
    harnessProfile: 'frontier-native',
    isolation: 'verification'
  })
  expect(starts[1][1]).not.toHaveProperty('harnessProfile')
  expect(starts[1][1]).not.toHaveProperty('isolation')
})
it.each([
  ['harness-profile', 'turbo', /--harness-profile must be one of frontier-native, guided/],
  ['isolation', 'network', /--isolation must be one of filesystem, backend, context, verification/]
])('refuses --%s %s before starting anything', async (flag, value, message) => {
  const call = vi.spyOn(client, 'call').mockResolvedValueOnce(success({ place: null }))
  await expect(launch(new Map([[flag, value]]))).rejects.toThrow(message)
  expect(call.mock.calls.map(([method]) => method)).not.toContain('orchestration.workerStart')
})
