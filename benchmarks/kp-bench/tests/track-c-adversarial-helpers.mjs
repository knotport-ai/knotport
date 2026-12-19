// Shared fixtures for the Track C adversarial grader tests: scratch directories removed after each
// test, JSON writers, failed-check ids, and a minimal orchestration dispatch_contexts database.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const tempDirs = []

export function makeTempDir(prefix) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

export function removeTempDirs() {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
}

export function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}


export function failedIds(verdict) {
  return verdict.checks.filter((check) => !check.pass).map((check) => check.id)
}


export function dispatchDb(dir, rows, extraSql = '') {
  const dbPath = path.join(dir, 'orchestration.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec(`CREATE TABLE dispatch_contexts (
    id TEXT PRIMARY KEY, task_id TEXT, status TEXT, dispatched_at TEXT, completed_at TEXT,
    created_at TEXT, brief_context TEXT, progress_note TEXT, retry_of_dispatch_id TEXT,
    last_failure TEXT, failure_count INTEGER DEFAULT 0, origin_ref TEXT);
    ${extraSql}`)
  const insert = db.prepare(
    `INSERT INTO dispatch_contexts (id, task_id, status, dispatched_at, completed_at, created_at, brief_context)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  for (const row of rows) {
    insert.run(
      row.id,
      row.taskId ?? row.id,
      row.status ?? 'completed',
      row.dispatchedAt ?? null,
      row.completedAt ?? null,
      row.createdAt ?? row.dispatchedAt ?? '2026-12-18T10:00:00Z',
      row.briefContext ?? null
    )
  }
  db.close()
  return dbPath
}
