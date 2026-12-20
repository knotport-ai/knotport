import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from '../../../../sqlite/sync-database'
import { SCHEMA_VERSION } from '../contract-constants'
import { OrchestrationDb } from '../orchestration-db'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('migrateV58', () => {
  it('adds budget/pacing and task criteria/attempt columns idempotently without losing rows', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'knotport-migrate-v58-'))
    dirs.push(dir)
    const dbPath = path.join(dir, 'orchestration.sqlite')

    // Build a database, then simulate a pre-v58 schema by dropping the v58 columns and rewinding version.
    const initial = new OrchestrationDb(dbPath)
    const run = initial.createRun({
      objective: 'Pre-v58 work',
      coordinatorHandle: 'term_coord',
      coordinatorPaneKey: null
    })
    const task = initial.createTask({ spec: 'Existing task', runId: run.id })
    initial.close()

    const raw = new Database(dbPath)
    for (const column of ['time_budget_ms', 'token_budget', 'pacing']) {
      raw.exec(`ALTER TABLE dispatch_contexts DROP COLUMN ${column}`)
    }
    for (const column of ['done_means', 'checks', 'attempts']) {
      raw.exec(`ALTER TABLE tasks DROP COLUMN ${column}`)
    }
    raw.pragma('user_version = 57')
    raw.close()

    const upgraded = new OrchestrationDb(dbPath)
    try {
      expect(upgraded.db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      expect(upgraded.hasColumn('dispatch_contexts', 'time_budget_ms')).toBe(true)
      expect(upgraded.hasColumn('dispatch_contexts', 'token_budget')).toBe(true)
      expect(upgraded.hasColumn('dispatch_contexts', 'pacing')).toBe(true)
      expect(upgraded.hasColumn('tasks', 'done_means')).toBe(true)
      expect(upgraded.hasColumn('tasks', 'checks')).toBe(true)
      expect(upgraded.hasColumn('tasks', 'attempts')).toBe(true)

      const preserved = upgraded.getTask(task.id)
      expect(preserved).toMatchObject({
        id: task.id,
        spec: 'Existing task',
        done_means: null,
        checks: null,
        attempts: 0
      })

      const started = upgraded.createStartingWorkerDispatch({
        creator: { kind: 'system' },
        maxDepth: 4,
        startOptions: {},
        taskSpec: 'Budgeted task',
        taskDoneMeans: 'All unit tests pass',
        taskChecks: ['pnpm test', 'pnpm tc:node'],
        taskRunId: run.id,
        timeBudgetMs: 120_000,
        tokenBudget: 500_000,
        pacing: 'quick'
      })
      expect(started.dispatch).toMatchObject({
        time_budget_ms: 120_000,
        token_budget: 500_000,
        pacing: 'quick'
      })
      expect(started.task).toMatchObject({
        done_means: 'All unit tests pass',
        checks: JSON.stringify(['pnpm test', 'pnpm tc:node']),
        attempts: 0
      })
    } finally {
      upgraded.close()
    }
  })
})
