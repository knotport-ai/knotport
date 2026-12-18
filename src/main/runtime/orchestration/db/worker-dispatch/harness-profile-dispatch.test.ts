import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'

const open: OrchestrationDb[] = []
afterEach(() => {
  for (const db of open.splice(0)) {
    db.close()
  }
})

function newDb(): OrchestrationDb {
  const db = new OrchestrationDb(':memory:')
  open.push(db)
  return db
}

const START = { creator: { kind: 'system' as const }, maxDepth: 10, startOptions: {} }

describe('Dispatch harness profile and isolation reason', () => {
  it('records the values a start passes, and null when it passes none', () => {
    const db = newDb()
    const tagged = db.createStartingWorkerDispatch({
      ...START,
      taskSpec: 'Tagged work',
      taskRunId: 'run_legacy_local',
      harnessProfile: 'frontier-native',
      isolationReason: 'verification'
    })
    expect(tagged.dispatch).toMatchObject({
      harness_profile: 'frontier-native',
      isolation_reason: 'verification'
    })
    const plain = db.createStartingWorkerDispatch({
      ...START,
      taskSpec: 'Plain work',
      taskRunId: 'run_legacy_local'
    })
    expect(plain.dispatch).toMatchObject({ harness_profile: null, isolation_reason: null })
  })

  it('keeps the earlier values on a retry or follow-up that passes none, and takes new ones', () => {
    const db = newDb()
    const initial = db.createStartingWorkerDispatch({
      ...START,
      taskSpec: 'Initial work',
      taskRunId: 'run_legacy_local',
      harnessProfile: 'guided',
      isolationReason: 'filesystem'
    })
    const followUp = db.createStartingWorkerDispatch({
      ...START,
      taskSpec: 'Follow-up work',
      taskRunId: 'run_legacy_local',
      followUpOf: initial.dispatch.id
    })
    expect(followUp.dispatch).toMatchObject({
      harness_profile: 'guided',
      isolation_reason: 'filesystem'
    })

    db.failWorkerStart(followUp.dispatch.id, 'agent_readiness', 'timed out')
    const retry = db.createStartingWorkerDispatch({
      ...START,
      taskId: followUp.task.id,
      retryOf: followUp.dispatch.id,
      harnessProfile: 'frontier-native'
    })
    expect(retry.dispatch).toMatchObject({
      harness_profile: 'frontier-native',
      isolation_reason: 'filesystem'
    })
  })
})
