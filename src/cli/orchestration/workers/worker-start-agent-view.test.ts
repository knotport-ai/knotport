import { expect, it } from 'vitest'
import { isLiveWorkerStart, workerStartFailure, WORKER_START_VIEW } from './worker-start-agent-view'

it.each([
  ['ready', undefined, undefined, true],
  ['starting', undefined, 'agent_not_ready', true],
  ['outcome_unknown', 'unobserved', 'turn_start_unobserved', true],
  ['outcome_unknown', undefined, 'start_outcome_unknown', false],
  ['failed', undefined, 'start_failed', false]
] as const)('classifies %s with turn %s consistently', (state, turnStart, code, live) => {
  const value = { state, turnStart, dispatchId: 'dispatch:1', taskId: 'task:1' }
  const failure = workerStartFailure(value)
  expect(WORKER_START_VIEW.failure?.(value)).toEqual(failure)
  expect(failure?.code).toBe(code)
  expect(isLiveWorkerStart(value)).toBe(live)
  if (failure) {
    expect(failure.exitCode ?? 1).toBe(live ? 0 : 1)
  }
})

it('keeps the item reminder in the default agent view alongside the existing next action', () => {
  const value = {
    state: 'ready',
    taskId: 'task_1',
    dispatchId: 'ctx_local',
    itemReminder: 'Attach with --item <n>',
    next: 'Wait for results'
  }
  const fields = WORKER_START_VIEW.fields(value)
  expect(fields.itemReminder).toBe(value.itemReminder)
  expect(fields.next).toBe(value.next)
  expect(WORKER_START_VIEW.text?.(fields, value)).toContain(value.itemReminder)
})
