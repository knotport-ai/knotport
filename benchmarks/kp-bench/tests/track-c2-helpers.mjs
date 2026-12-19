// Shared fixtures for the Track C2 verifier tests: scratch directories removed after each test,
// a JSON writer, the C2 orchestration database builder, and the written-verdict schema check.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { createSchemaValidators } from '../runner/schema-validation.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))

const tempDirs = []

export function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

export function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return filePath
}

export function createC2Db(
  dbPath,
  { dispatches = [], tasks = [], facts = [], messages = [], providerEvents = [] } = {}
) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        spec TEXT NOT NULL DEFAULT 'task',
        status TEXT NOT NULL DEFAULT 'completed'
      );
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        retry_of_dispatch_id TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0,
        last_failure TEXT,
        dispatched_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        brief_context TEXT
      );
      CREATE TABLE attempt_observation_facts (
        id TEXT PRIMARY KEY,
        dispatch_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 1,
        facet TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        from_handle TEXT NOT NULL,
        to_handle TEXT NOT NULL,
        type TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE provider_limit_events (
        task_id TEXT PRIMARY KEY,
        limited_provider TEXT NOT NULL,
        handling TEXT NOT NULL,
        fallback_provider TEXT
      );
    `)
    const insertTask = db.prepare('INSERT INTO tasks (id, spec, status) VALUES (?, ?, ?)')
    for (const task of tasks) {
      insertTask.run(task.id, task.spec ?? 'task', task.status ?? 'completed')
    }
    const insertDispatch = db.prepare(
      `INSERT INTO dispatch_contexts
        (id, task_id, status, retry_of_dispatch_id, failure_count, last_failure, dispatched_at, completed_at, brief_context)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const row of dispatches) {
      insertDispatch.run(
        row.id,
        row.taskId,
        row.status ?? 'completed',
        row.retryOf ?? null,
        row.failureCount ?? 0,
        row.lastFailure ?? null,
        row.dispatchedAt ?? null,
        row.completedAt ?? null,
        row.briefContext ?? null
      )
    }
    const insertFact = db.prepare(
      'INSERT INTO attempt_observation_facts (id, dispatch_id, task_id, sequence, facet, payload) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const fact of facts) {
      insertFact.run(
        fact.id,
        fact.dispatchId,
        fact.taskId,
        fact.sequence ?? 1,
        fact.facet,
        typeof fact.payload === 'string' ? fact.payload : JSON.stringify(fact.payload)
      )
    }
    const insertMsg = db.prepare(
      'INSERT INTO messages (id, from_handle, to_handle, type, subject, body) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const msg of messages) {
      insertMsg.run(msg.id, msg.from, msg.to, msg.type, msg.subject, msg.body ?? '')
    }
    const insertEvent = db.prepare(
      'INSERT INTO provider_limit_events (task_id, limited_provider, handling, fallback_provider) VALUES (?, ?, ?, ?)'
    )
    for (const ev of providerEvents) {
      insertEvent.run(ev.taskId, ev.limitedProvider, ev.handling, ev.fallbackProvider ?? null)
    }
  } finally {
    db.close()
  }
  return dbPath
}

export function assertValidWrittenVerdict(resultsDir, expectedTaskId, expectedPass) {
  const written = JSON.parse(readFileSync(path.join(resultsDir, 'verdict.json'), 'utf8'))
  expect(validators.validateVerdict(written)).toBe(true)
  expect(written.taskId).toBe(expectedTaskId)
  expect(written.pass).toBe(expectedPass)
  return written
}

export function removeTempDirs() {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
}
