import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import {
  openReadOnlyDatabase,
  readJournalFormat,
  snapshotDatabase,
  tableExists
} from '../runner/sqlite-readonly.mjs'
import { stageReadOnlyDatabase } from '../runner/verify-inputs.mjs'

const TASKS_ROOT = path.resolve(import.meta.dirname, '..', 'tasks')

function trackCVerifiers() {
  return ['C1', 'C2', 'C3', 'C4', 'C5'].flatMap((track) =>
    readdirSync(path.join(TASKS_ROOT, track))
      .toSorted()
      .map((taskDir) => ({
        taskId: taskDir,
        entry: path.join(TASKS_ROOT, track, taskDir, 'verifier', 'verify.mjs')
      }))
  )
}

describe('read-only SQLite access to a live WAL database', () => {
  let root
  let liveDb
  let livePath
  let rawWalCopy
  let stagedSnapshot

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'kp-bench-wal-probe-'))
    livePath = path.join(root, 'live', 'orchestration.db')
    mkdirSync(path.dirname(livePath))
    // The real runtime database, held open so its schema still sits in the WAL.
    liveDb = new OrchestrationDb(livePath)
    // What the old runner staged: the main file and -wal, in a directory then made read-only.
    const rawDir = path.join(root, 'raw-inputs')
    mkdirSync(rawDir)
    rawWalCopy = path.join(rawDir, 'orchestration.db')
    for (const suffix of ['', '-wal']) {
      if (existsSync(`${livePath}${suffix}`)) {
        copyFileSync(`${livePath}${suffix}`, `${rawWalCopy}${suffix}`)
      }
    }
    chmodSync(rawDir, 0o555)
    const stagedDir = path.join(root, 'staged-inputs')
    stagedSnapshot = stageReadOnlyDatabase(livePath, stagedDir)
    chmodSync(stagedDir, 0o555)
  })

  afterAll(() => {
    liveDb?.close()
    for (const dir of ['raw-inputs', 'staged-inputs']) {
      chmodSync(path.join(root, dir), 0o755)
    }
    rmSync(root, { recursive: true, force: true })
  })

  it('stages a rollback-journal snapshot that keeps every real table', () => {
    expect(readJournalFormat(livePath)).toBe('wal')
    expect(readJournalFormat(stagedSnapshot)).toBe('rollback')
    const db = openReadOnlyDatabase(stagedSnapshot)
    try {
      for (const table of ['dispatch_contexts', 'tasks', 'messages', 'decision_gates']) {
        expect(tableExists(db, table)).toBe(true)
      }
    } finally {
      db.close()
    }
    expect(() => snapshotDatabase(path.join(root, 'missing.db'), path.join(root, 'x.db'))).toThrow(
      /not found/
    )
  })

  it('reads a raw WAL copy in a read-only directory without writing next to it', () => {
    const before = readdirSync(path.dirname(rawWalCopy)).toSorted()
    const db = openReadOnlyDatabase(rawWalCopy)
    try {
      expect(tableExists(db, 'dispatch_contexts')).toBe(true)
    } finally {
      db.close()
    }
    expect(readdirSync(path.dirname(rawWalCopy)).toSorted()).toEqual(before)
  })

  it.each([
    ['runner-staged snapshot', () => stagedSnapshot],
    ['raw WAL copy', () => rawWalCopy]
  ])(
    'runs all 28 Track C verifiers on a %s with zero verifier errors',
    (_label, dbPath) => {
      const verifiers = trackCVerifiers()
      expect(verifiers).toHaveLength(28)
      const errors = []
      for (const { taskId, entry } of verifiers) {
        const candidate = mkdtempSync(path.join(root, 'candidate-'))
        const results = path.join(root, 'results', `${taskId}-${path.basename(candidate)}`)
        const run = spawnSync(
          process.execPath,
          [entry, '--candidate', candidate, '--results', results, '--db', dbPath()],
          { encoding: 'utf8', timeout: 60_000 }
        )
        const verdictPath = path.join(results, 'verdict.json')
        if (!existsSync(verdictPath)) {
          errors.push(`${taskId}: no verdict.json (exit ${run.status}): ${run.stderr.slice(-400)}`)
          continue
        }
        const verdict = JSON.parse(readFileSync(verdictPath, 'utf8'))
        const readonlyFailure = verdict.checks.find((check) =>
          /readonly database|unable to open database/i.test(String(check.detail))
        )
        if (readonlyFailure || /readonly database/i.test(run.stderr)) {
          errors.push(`${taskId}: ${readonlyFailure?.detail ?? run.stderr.slice(-400)}`)
        }
        if (![0, 1].includes(run.status)) {
          errors.push(`${taskId}: exit ${run.status}`)
        }
      }
      expect(errors).toEqual([])
    },
    300_000
  )
})
