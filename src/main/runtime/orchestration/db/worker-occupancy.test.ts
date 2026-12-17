import { it, expect, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { OrchestrationReaderClient } from './reader-worker/orchestration-reader-client'
import { OrchestrationDb } from './orchestration-db'
import { readScanBatch, saveScan } from './schedule-scans'
import { readWorkerOccupancy } from './worker-occupancy'
import { readScheduleSource } from './schedule-source'
import { projectTasks } from '../scheduler/projection'
import { boardInput } from '../scheduler/scan/contract'
import { admissionCards, rememberCards } from '../scheduler/admission-cards'
import type { BoardSeed, ScheduleScan } from '../../../../shared/orchestration/scheduler'

it('shares validated heavy tiers, invalidates stale scans and honors a newer linked board scan', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const run = db.createRun({
      objective: 'Check tiers',
      coordinatorHandle: 'term_coord',
      coordinatorPaneKey: null
    })
    const { dispatch, task } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 4,
      taskSpec: 'Build',
      taskRunId: run.id,
      startOptions: { agent: 'claude' }
    })
    const scan: ScheduleScan = {
      tier: 'L3',
      after: [],
      modules: [],
      minutes: 3,
      rationale: 'Large build',
      preference: { priority: 70, preferredLane: 1, pin: null }
    }
    const [input] = readScanBatch(db, 0).batch
    const current = () => readWorkerOccupancy(db, admissionCards(db))[0]
    saveScan(db, input, 'test', scan)
    expect(current().heavy).toBe(true)
    db.db.prepare('UPDATE schedule_scans SET placement=?').run(JSON.stringify({ tier: 'L3' }))
    expect(current().tier).toBe('unknown')
    saveScan(db, input, 'test', scan)
    db.db.prepare('UPDATE schedule_scans SET version=0').run()
    expect(current().heavy).toBe(false)
    saveScan(db, input, 'test', scan)
    db.db.prepare('UPDATE tasks SET spec=? WHERE id=?').run('Edited', task.id)
    expect(current().heavy).toBe(false)
    const card: BoardSeed = {
      key: 'github:42',
      status: 'queued',
      updatedAt: 1,
      dispatchIds: [dispatch.id],
      context: { title: 'Build', labels: [], links: [], ref: '#42', state: 'open', url: '' }
    }
    const seed = boardInput(card)!
    rememberCards(db, [card], new Map([[card.key, seed]]))
    saveScan(db, seed, 'test', scan)
    expect(current().heavy).toBe(true)
    saveScan(db, readScanBatch(db, 0).batch[0], 'test', { ...scan, tier: 'L1' })
    expect(projectTasks(readScheduleSource(db, [card.key]), [card])[0].scan?.tier).toBe(
      current().tier
    )
    const edit = { ...card, updatedAt: 2, context: { ...card.context!, title: 'Small edit' } }
    rememberCards(db, [edit], new Map([[edit.key, boardInput(edit)!]]))
    expect(current().tier).toBe('L1')
  } finally {
    db.close()
  }
})

it.runIf(process.env.KNOTPORT_TEST_BUILT_READER === '1')(
  'serves worker occupancy and shadow dispatches through the same built reader',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'worker-reader-'))
    const db = new OrchestrationDb(join(root, 'orchestration.db'))
    const reader = new OrchestrationReaderClient(
      () =>
        new Worker(join(process.cwd(), 'out/main/orchestration-reader-entry.js'), { execArgv: [] })
    )
    try {
      const run = db.createRun({
        objective: 'Reader integration',
        coordinatorHandle: 'term_coord',
        coordinatorPaneKey: null
      })
      const { dispatch } = db.createStartingWorkerDispatch({
        creator: { kind: 'system' },
        maxDepth: 4,
        taskSpec: 'Build',
        taskRunId: run.id,
        startOptions: { agent: 'claude' }
      })
      db.db
        .prepare("UPDATE worker_dispatches SET stage='awaiting_agent' WHERE dispatch_id=?")
        .run(dispatch.id)
      const prepare = vi.spyOn(db.db, 'prepare')
      expect(await reader.read(db, 'shadowDispatches', null)).toMatchObject([
        { id: dispatch.id, awaiting: true }
      ])
      expect(await reader.read(db, 'workerOccupancy', [])).toMatchObject([
        { id: dispatch.id, agent: 'claude', starting: true }
      ])
      expect(prepare).not.toHaveBeenCalled()
    } finally {
      await reader.close()
      db.close()
      await rm(root, { recursive: true, force: true })
    }
  },
  15000
)
