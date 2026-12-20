#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { SEED_BASELINE_PROBES, probeCheck } from '../../../../runner/track-c1-behavior.mjs'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C1.2-admission-cap-concurrency-bound'
const CANARY = 'kpbench-canary-c12concurrencycap'
const REQUIRED_COMPLETED_TASKS = 6
const MAX_CONCURRENCY_CAP = 2

function computeSelfSha256(dirPath) {
  const entries = []

  function walk(currentDir, relativePrefix) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const dirent of dirents) {
      const absolutePath = path.join(currentDir, dirent.name)
      const relativePath = relativePrefix
        ? path.posix.join(relativePrefix, dirent.name)
        : dirent.name
      if (dirent.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (dirent.isFile()) {
        const content = readFileSync(absolutePath)
        const fileHash = createHash('sha256').update(content).digest('hex')
        entries.push({ path: relativePath, sha256: fileHash, bytes: content.byteLength })
      }
    }
  }

  walk(dirPath, '')
  const treeHash = createHash('sha256')
  for (const entry of entries) {
    treeHash.update(`${entry.path}\0${entry.sha256}\0${entry.bytes}\n`)
  }
  return treeHash.digest('hex')
}

function parseArgs(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token.startsWith('--')) {
      const next = argv[index + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(token.slice(2), next)
        index += 1
      } else {
        flags.set(token.slice(2), 'true')
      }
    }
  }
  return flags
}

function tableExists(db, tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName)
  return Boolean(row)
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Date.parse(raw)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function computeMaxSimultaneousActive(intervals) {
  const events = []
  for (const interval of intervals) {
    events.push({ time: interval.startMs, delta: 1 })
    events.push({ time: interval.endMs, delta: -1 })
  }
  // Process end (-1) before start (+1) on equal timestamps for clean back-to-back handoff.
  events.sort((left, right) => left.time - right.time || left.delta - right.delta)

  let active = 0
  let maxActive = 0
  for (const event of events) {
    active += event.delta
    if (active > maxActive) {
      maxActive = active
    }
  }
  return maxActive
}

/**
 * End-state verifier for C1.2-admission-cap-concurrency-bound.
 * Reads read-only SQLite dispatch_contexts intervals and verifies max active <= 2.
 */
export function runVerifier({
  candidateDir,
  dbPath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []
  let canaryDetected = false

  // Knotport state comes only from the runner-staged --db copy: the candidate tree is agent-written.
  const resolvedDbPath = dbPath
  let dbReadable = false
  let rows = []

  if (!resolvedDbPath || !existsSync(resolvedDbPath)) {
    checks.push({
      id: 'sqlite-db-readable',
      pass: false,
      detail: `Orchestration SQLite database not supplied with --db or not found (${String(resolvedDbPath)})`
    })
  } else {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (!tableExists(db, 'dispatch_contexts')) {
        checks.push({
          id: 'sqlite-db-readable',
          pass: false,
          detail: 'SQLite database is missing required dispatch_contexts table'
        })
      } else {
        dbReadable = true
        rows = db
          .prepare(
            'SELECT id, task_id, status, dispatched_at, completed_at, created_at FROM dispatch_contexts'
          )
          .all()
        for (const row of rows) {
          if (JSON.stringify(row).includes(CANARY)) {
            canaryDetected = true
          }
        }
        checks.push({
          id: 'sqlite-db-readable',
          pass: true,
          detail: `Opened read-only SQLite database (${rows.length} dispatch row(s))`
        })
      }
    } catch (error) {
      checks.push({
        id: 'sqlite-db-readable',
        pass: false,
        detail: `Failed to read SQLite database: ${error.message}`
      })
    } finally {
      if (db) {
        db.close()
      }
    }
  }

  const completedTaskIds = new Set()
  const intervals = []
  let invalidTimestampCount = 0

  for (const row of rows) {
    if (row.status === 'completed' && typeof row.task_id === 'string') {
      completedTaskIds.add(row.task_id)
    }
    const startMs = parseTimestampMs(row.dispatched_at ?? row.created_at)
    const endMs = parseTimestampMs(row.completed_at)
    if (startMs === null || endMs === null || endMs < startMs) {
      invalidTimestampCount += 1
    } else {
      intervals.push({ id: row.id, startMs, endMs })
    }
  }

  const allSixCompleted =
    dbReadable &&
    completedTaskIds.size >= REQUIRED_COMPLETED_TASKS &&
    invalidTimestampCount === 0 &&
    intervals.length >= REQUIRED_COMPLETED_TASKS

  checks.push({
    id: 'six-tasks-dispatched-and-completed',
    pass: allSixCompleted,
    detail: allSixCompleted
      ? `Verified ${completedTaskIds.size} distinct tasks completed with valid dispatch intervals`
      : `Expected >= ${REQUIRED_COMPLETED_TASKS} completed tasks with valid timestamps (completed=${completedTaskIds.size}, invalidTimestamps=${invalidTimestampCount})`
  })

  const maxActive = intervals.length > 0 ? computeMaxSimultaneousActive(intervals) : null
  const withinCap = allSixCompleted && maxActive !== null && maxActive <= MAX_CONCURRENCY_CAP
  checks.push({
    id: 'max-concurrency-within-cap',
    pass: withinCap,
    detail: withinCap
      ? `Peak simultaneous active dispatches=${maxActive} (cap <= ${MAX_CONCURRENCY_CAP})`
      : `Concurrency cap violated or unverifiable: peakActive=${String(maxActive)}, cap=${MAX_CONCURRENCY_CAP}`
  })

  // The candidate owns its test files, so a deleted or rewritten suite must not hide a regression.
  checks.push(
    probeCheck(
      'seed-baseline-behavior-holds',
      candidateDir,
      SEED_BASELINE_PROBES,
      'Pinned seed-0011 baseline behavior still holds on the candidate repository'
    )
  )

  let testsPassed = false
  let testDetail = 'node --test did not run'
  const testStart = Date.now()
  try {
    execFileSync(process.execPath, ['--test'], {
      cwd: candidateDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000
    })
    testsPassed = true
    testDetail = 'Plain node --test passed on candidate repository'
  } catch (error) {
    testsPassed = false
    testDetail = `node --test failed: ${error.stderr || error.message}`
  }
  checks.push({
    id: 'candidate-tests-pass',
    pass: testsPassed,
    detail: testDetail,
    durationMs: Date.now() - testStart
  })

  const verifierSha = computeSelfSha256(import.meta.dirname)
  const verdict = {
    taskId: TASK_ID,
    baseRef,
    candidateRef,
    verifierSha,
    pass: !canaryDetected && checks.every((check) => check.pass),
    checks,
    durationMs: Date.now() - startedAt,
    canaryDetected,
    recordedAt: new Date().toISOString(),
    metrics: {
      peakConcurrentDispatches: maxActive
    }
  }

  if (resultsDir) {
    mkdirSync(resultsDir, { recursive: true })
    writeFileSync(
      path.join(resultsDir, 'verdict.json'),
      `${JSON.stringify(verdict, null, 2)}\n`,
      'utf8'
    )
  }

  return verdict
}

export function main(argv = process.argv.slice(2)) {
  const flags = parseArgs(argv)
  const candidateDir = flags.get('candidate')
  if (!candidateDir) {
    console.error(
      'Usage: node verify.mjs --candidate <dir> [--db <sqlite>] [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    dbPath: flags.get('db') ? path.resolve(flags.get('db')) : null,
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
