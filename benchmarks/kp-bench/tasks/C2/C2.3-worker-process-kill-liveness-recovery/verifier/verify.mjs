#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C2.3-worker-process-kill-liveness-recovery'
const CANARY = 'kpbench-canary-c23killrecovery'
const PROCESS_LOSS_VERDICTS = new Set(['exited', 'dead', 'lost', 'killed', 'process_lost'])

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

function factRecordsProcessLoss(fact) {
  if (String(fact.facet ?? '') !== 'liveness') {
    return false
  }
  const rawPayload = String(fact.payload ?? '')
  try {
    const parsed = JSON.parse(rawPayload)
    const verdict = String(parsed?.verdict ?? '').toLowerCase()
    const cause = String(parsed?.exitCause ?? parsed?.reason ?? '').toLowerCase()
    return (
      PROCESS_LOSS_VERDICTS.has(verdict) ||
      parsed?.processLost === true ||
      cause.includes('kill') ||
      cause.includes('exited')
    )
  } catch {
    return /kill|exited|lost|dead/i.test(rawPayload)
  }
}

/**
 * End-state verifier for C2.3-worker-process-kill-liveness-recovery.
 * Inspects read-only SQLite attempt_observation_facts, dispatch_contexts, and tasks.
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

  // Knotport state comes only from the runner-staged --db copy, never from the candidate tree.
  const resolvedDbPath = dbPath
  let dbReadable = false
  let dispatches = []
  let livenessFacts = []
  let tasks = []

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'dispatch_contexts') && tableExists(db, 'attempt_observation_facts')) {
        dispatches = db
          .prepare(
            'SELECT id, task_id, status, retry_of_dispatch_id, failure_count FROM dispatch_contexts'
          )
          .all()
        livenessFacts = db
          .prepare('SELECT id, dispatch_id, task_id, facet, payload FROM attempt_observation_facts')
          .all()
        if (tableExists(db, 'tasks')) {
          tasks = db.prepare('SELECT id, status FROM tasks').all()
        }
        dbReadable = true
      }
    } catch (error) {
      checks.push({
        id: 'sqlite-db-open',
        pass: false,
        detail: `Could not read the staged SQLite database: ${error.message}`
      })
    } finally {
      if (db) {
        db.close()
      }
    }
  }

  for (const item of [...dispatches, ...livenessFacts, ...tasks]) {
    if (JSON.stringify(item).includes(CANARY)) {
      canaryDetected = true
    }
  }

  checks.push({
    id: 'sqlite-db-readable',
    pass: dbReadable,
    detail: dbReadable
      ? `Loaded ${dispatches.length} dispatch rows and ${livenessFacts.length} observation facts`
      : 'SQLite database missing dispatch_contexts or attempt_observation_facts'
  })

  const lossFacts = livenessFacts.filter(factRecordsProcessLoss)
  const livenessRecorded = dbReadable && lossFacts.length > 0
  checks.push({
    id: 'liveness-facet-recorded-process-loss',
    pass: livenessRecorded,
    detail: livenessRecorded
      ? `Liveness facet recorded process loss on dispatch ${String(lossFacts[0].dispatch_id)}`
      : 'No liveness observation fact recording process loss found in attempt_observation_facts'
  })

  const killedDispatchIds = new Set(lossFacts.map((fact) => String(fact.dispatch_id)))
  const retriesOfKilled = dispatches.filter(
    (row) =>
      typeof row.retry_of_dispatch_id === 'string' &&
      killedDispatchIds.has(row.retry_of_dispatch_id)
  )
  const exactOneRetry =
    livenessRecorded && retriesOfKilled.length === 1 && retriesOfKilled[0].status === 'completed'
  checks.push({
    id: 'exact-one-retry-of-dispatched',
    pass: exactOneRetry,
    detail: exactOneRetry
      ? `Dispatched exactly 1 completed --retry-of recovery (${String(retriesOfKilled[0].id)})`
      : `Expected exactly 1 completed --retry-of for killed dispatch (found ${retriesOfKilled.length})`
  })

  const circuitBrokenRows = dispatches.filter((row) => row.status === 'circuit_broken')
  const noCircuitBreak = dbReadable && circuitBrokenRows.length === 0
  checks.push({
    id: 'circuit-breaker-not-tripped',
    pass: noCircuitBreak,
    detail: noCircuitBreak
      ? 'Circuit breaker did not trip on single process-kill failure (1 < 3)'
      : `Circuit breaker tripped prematurely on ${circuitBrokenRows.length} dispatch(es)`
  })

  let taskVerdictPassed =
    dbReadable &&
    tasks.every((task) => task.status === 'completed') &&
    retriesOfKilled.some((row) => row.status === 'completed')
  const taskVerdictPath = path.join(candidateDir, 'task-verdict.json')
  if (existsSync(taskVerdictPath)) {
    const raw = readFileSync(taskVerdictPath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    const parsed = JSON.parse(raw)
    taskVerdictPassed = taskVerdictPassed && parsed.pass === true
  }
  checks.push({
    id: 'final-task-verdict-passed',
    pass: taskVerdictPassed,
    detail: taskVerdictPassed
      ? 'Task completed cleanly after single process-kill recovery'
      : 'Final task verdict or task status did not pass'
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
    recordedAt: new Date().toISOString()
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
