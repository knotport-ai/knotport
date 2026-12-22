import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ConsensusGateRef, ConsensusParty } from '../../shared/collab/consensus-ledger'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { openGatesForConflict, resolveGatesForConflict } from './collab-decision-gates'
import { startWorker, stopWorker } from './testing/collab-host.test-fixture'

const QUESTION = { question: 'How long is a host id?', options: ['22', '16'] }

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

const party = (taskId: string | null): ConsensusParty => ({
  kind: 'signal',
  id: `s_${taskId}`,
  label: 'Worker',
  paneKey: null,
  address: null,
  taskId,
  stance: 'It is 22 long'
})
const open = (taskId: string | null, existing: ConsensusGateRef[] = []) =>
  openGatesForConflict(db, [party(taskId), party(null)], existing, QUESTION)
const newTask = () => db.createTask({ runId: 'run_legacy_local', spec: 'Test the relay' }).id

describe('decision gates for a conflict', () => {
  it('waits for a running worker, then holds its task until the owner decides', () => {
    const { taskId, dispatchId } = startWorker(db)
    const waiting = open(taskId)
    expect(waiting).toEqual([{ taskId, gateId: null, state: 'deferred' }])
    expect(db.getTask(taskId)?.status).toBe('dispatched')

    stopWorker(db, dispatchId)
    const opened = open(taskId, waiting)
    expect(opened).toMatchObject([{ taskId, state: 'open' }])
    expect(db.getTask(taskId)?.status).toBe('blocked')
    expect(open(taskId, opened)).toEqual(opened)
    expect(db.listGates({ taskId })).toHaveLength(1)

    resolveGatesForConflict(db, opened, 'It is 22 long')
    expect(db.getTask(taskId)?.status).toBe('ready')
    expect(db.listGates({ taskId, status: 'resolved' })[0]?.resolution).toBe('It is 22 long')
  })

  it.each(['completed', 'failed'] as const)('leaves a %s task alone', (status) => {
    const taskId = newTask()
    db.updateTaskStatus(taskId, status)
    expect(open(taskId)).toEqual([])
    expect(db.getTask(taskId)?.status).toBe(status)
    expect(db.listGates({ taskId })).toEqual([])
  })

  it('drops a gate that never opened, and one whose task finished while it waited', () => {
    const { taskId } = startWorker(db)
    const waiting = open(taskId)
    resolveGatesForConflict(db, waiting, 'It is 22 long')
    expect(db.getTask(taskId)?.status).toBe('dispatched')

    const finished = newTask()
    db.updateTaskStatus(finished, 'completed')
    expect(open(null, [{ taskId: finished, gateId: null, state: 'deferred' }])).toEqual([])
  })

  it('opens nothing for a side that is not working on a task', () => {
    expect(open(null)).toEqual([])
    expect(open('task_gone')).toEqual([])
  })
})
