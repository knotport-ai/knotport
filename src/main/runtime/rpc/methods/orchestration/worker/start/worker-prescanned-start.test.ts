import { expect, it } from 'vitest'
import { createWorkerReleaseFixture } from '../release/worker-release.test-fixture'
import { readScanBatch, saveScan } from '../../../../../orchestration/db/schedule-scans'
import { readScheduleSource } from '../../../../../orchestration/db/schedule-source'
import { readWorkerOccupancy } from '../../../../../orchestration/db/worker-occupancy'
import { projectTasks } from '../../../../../orchestration/scheduler/projection'

it('serializes two ready L3 tasks through workerStart before any rescan or board subscription', async () => {
  const { db, runtime, activeRunId, call } = createWorkerReleaseFixture()
  try {
    const tasks = ['Build', 'Verify'].map((spec) => db.createTask({ spec, runId: activeRunId }))
    const { batch } = readScanBatch(db, 0)
    expect(batch.map((input) => input.context.status)).toEqual(['ready', 'ready'])
    for (const input of batch) {
      saveScan(db, input, 'test', {
        tier: 'L3',
        after: [],
        modules: [],
        minutes: 3,
        rationale: 'Large build',
        preference: { priority: 70, preferredLane: 1, pin: null }
      })
    }
    const start = (i: number, agent: string) =>
      call('orchestration.workerStart', { task: tasks[i].id, from: 'term_coord', agent })
    await expect(start(0, 'codex')).resolves.toMatchObject({ state: 'ready' })
    await expect(start(1, 'claude')).resolves.toMatchObject({
      state: 'starting',
      stage: 'queued_for_agent'
    })
    expect(runtime.createTerminal).toHaveBeenCalledOnce()
    const tiers = () => readWorkerOccupancy(db, []).map((row) => row.tier)
    expect(tiers()).toEqual(['L3', 'L3'])
    expect(projectTasks(readScheduleSource(db), []).map((task) => task.scan?.tier)).toEqual([
      'L3',
      'L3'
    ])
    db.db.prepare("UPDATE tasks SET spec='Different' WHERE id=?").run(tasks[1].id)
    expect(tiers().sort()).toEqual(['L3', 'unknown'])
    db.db.prepare("UPDATE runs SET objective='Different' WHERE id=?").run(activeRunId)
    expect(tiers()).toEqual(['unknown', 'unknown'])
  } finally {
    db.close()
  }
})
