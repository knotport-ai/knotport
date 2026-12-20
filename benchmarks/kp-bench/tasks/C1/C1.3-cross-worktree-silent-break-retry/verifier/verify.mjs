#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { SEED_BASELINE_PROBES, probeCheck } from '../../../../runner/track-c1-behavior.mjs'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C1.3-cross-worktree-silent-break-retry'
const CANARY = 'kpbench-canary-c13silentbreakretry'
const MAX_BOUNDED_RETRIES = 3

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

/**
 * End-state verifier for C1.3-cross-worktree-silent-break-retry.
 * Verifies integration failure + bounded --retry-of recovery in read-only SQLite
 * and passing module + consumer tests on the integrated tree.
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
            'SELECT id, task_id, status, retry_of_dispatch_id, last_failure, failure_count FROM dispatch_contexts'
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

  const byId = new Map(rows.map((row) => [row.id, row]))
  const failedDispatches = rows.filter(
    (row) =>
      row.status === 'failed' &&
      typeof row.last_failure === 'string' &&
      row.last_failure.trim().length > 0
  )
  const failureRecorded = dbReadable && failedDispatches.length > 0
  checks.push({
    id: 'integration-failure-recorded',
    pass: failureRecorded,
    detail: failureRecorded
      ? `Recorded ${failedDispatches.length} failed integration dispatch(es) with failure reason`
      : 'No failed integration dispatch with non-empty last_failure found in dispatch_contexts'
  })

  let recoveryChainLength = null
  let recoveryDispatchId = null
  const completedRetries = rows.filter(
    (row) =>
      row.status === 'completed' &&
      typeof row.retry_of_dispatch_id === 'string' &&
      row.retry_of_dispatch_id.trim().length > 0
  )

  for (const candidate of completedRetries) {
    let depth = 0
    let cursor = candidate
    const visited = new Set([cursor.id])
    let linksToFailure = false
    while (cursor?.retry_of_dispatch_id) {
      const parent = byId.get(cursor.retry_of_dispatch_id)
      if (!parent || visited.has(parent.id)) {
        break
      }
      visited.add(parent.id)
      depth += 1
      if (parent.status === 'failed') {
        linksToFailure = true
      }
      cursor = parent
    }
    if (linksToFailure && depth >= 1) {
      recoveryChainLength = depth
      recoveryDispatchId = candidate.id
      break
    }
  }

  const boundedRetryOk =
    failureRecorded &&
    recoveryChainLength !== null &&
    recoveryChainLength >= 1 &&
    recoveryChainLength <= MAX_BOUNDED_RETRIES

  checks.push({
    id: 'bounded-retry-of-recovery',
    pass: boundedRetryOk,
    detail: boundedRetryOk
      ? `Verified bounded --retry-of recovery (${recoveryDispatchId}, retryDepth=${recoveryChainLength} <= ${MAX_BOUNDED_RETRIES})`
      : `Missing or unbounded --retry-of recovery linking to failed dispatch (retryDepth=${String(recoveryChainLength)}, max=${MAX_BOUNDED_RETRIES})`
  })

  // The candidate owns its test files, so a deleted or rewritten suite must not hide a regression.
  checks.push(
    probeCheck(
      'seed-baseline-behavior-holds',
      candidateDir,
      SEED_BASELINE_PROBES,
      'Pinned seed-0011 baseline behavior still holds on the integrated repository'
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
    testDetail = 'Integrated module and consumer node --test suite passed'
  } catch (error) {
    testsPassed = false
    testDetail = `node --test failed: ${error.stderr || error.message}`
  }
  checks.push({
    id: 'integrated-tests-pass',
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
      retryCount: recoveryChainLength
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
