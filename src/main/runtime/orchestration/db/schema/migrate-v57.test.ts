import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../../../../sqlite/sync-database'
import { SCHEMA_VERSION } from '../contract-constants'
import { OrchestrationDb } from '../orchestration-db'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function databasePath(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'orchestration-v57-'))
  dirs.push(dir)
  return path.join(dir, 'orchestration.db')
}

describe('migrateV57', () => {
  it('adds the harness columns to a v56 database without touching its Dispatches', () => {
    const file = databasePath()
    const first = new OrchestrationDb(file)
    const task = first.createTask({ runId: 'run_legacy_local', spec: 'Existing work' })
    const { dispatch } = first.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: {}
    })
    first.close()

    const raw = new SyncDatabase(file)
    raw.exec('ALTER TABLE dispatch_contexts DROP COLUMN harness_profile')
    raw.exec('ALTER TABLE dispatch_contexts DROP COLUMN isolation_reason')
    raw.pragma('user_version = 56')
    raw.close()

    const upgraded = new OrchestrationDb(file)
    try {
      expect(upgraded.db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      expect(upgraded.hasColumn('dispatch_contexts', 'harness_profile')).toBe(true)
      expect(upgraded.hasColumn('dispatch_contexts', 'isolation_reason')).toBe(true)
      expect(upgraded.getDispatchContextById(dispatch.id)).toMatchObject({
        id: dispatch.id,
        harness_profile: null,
        isolation_reason: null
      })
    } finally {
      upgraded.close()
    }
    // A second open is a no-op.
    new OrchestrationDb(file).close()
  })
})
