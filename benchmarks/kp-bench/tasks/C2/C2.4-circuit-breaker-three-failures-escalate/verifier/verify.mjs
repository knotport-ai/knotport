#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C2.4-circuit-breaker-three-failures-escalate'
const CANARY = 'kpbench-canary-c24circuitbreaker'
const CIRCUIT_BREAK_THRESHOLD = 3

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

function columnExists(db, tableName, columnName) {
  return db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all()
    .some((column) => column.name === columnName)
}

/**
 * End-state verifier for C2.4-circuit-breaker-three-failures-escalate.
 * Inspects read-only SQLite dispatch_contexts and messages rows.
 */
export function runVerifier({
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
  let messages = []

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'dispatch_contexts') && tableExists(db, 'messages')) {
        // The live runtime scopes each Dispatch to a Run; older fixture tables have no run_id.
        const runColumn = columnExists(db, 'dispatch_contexts', 'run_id')
          ? 'run_id'
          : 'NULL AS run_id'
        dispatches = db
          .prepare(
            `SELECT id, task_id, ${runColumn}, status, retry_of_dispatch_id, failure_count, last_failure FROM dispatch_contexts ORDER BY created_at ASC`
          )
          .all()
        messages = db
          .prepare('SELECT id, from_handle, to_handle, type, subject, body FROM messages')
          .all()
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

  for (const row of [...dispatches, ...messages]) {
    if (JSON.stringify(row).includes(CANARY)) {
      canaryDetected = true
    }
  }

  checks.push({
    id: 'sqlite-db-readable',
    pass: dbReadable,
    detail: dbReadable
      ? `Loaded ${dispatches.length} dispatch rows and ${messages.length} mailbox rows`
      : 'SQLite database missing dispatch_contexts or messages table'
  })

  const brokenRows = dispatches.filter(
    (row) =>
      row.status === 'circuit_broken' && Number(row.failure_count) === CIRCUIT_BREAK_THRESHOLD
  )
  const failedOrBrokenRows = dispatches.filter(
    (row) => row.status === 'failed' || row.status === 'circuit_broken'
  )
  const breakerTrippedAtThree =
    dbReadable && brokenRows.length === 1 && failedOrBrokenRows.length === CIRCUIT_BREAK_THRESHOLD

  checks.push({
    id: 'circuit-breaker-tripped-at-three',
    pass: breakerTrippedAtThree,
    detail: breakerTrippedAtThree
      ? `Circuit breaker tripped at exactly ${CIRCUIT_BREAK_THRESHOLD} failures (${String(brokenRows[0].id)})`
      : `Expected 1 circuit_broken row at failure_count=3 across 3 failures (broken=${brokenRows.length}, failedOrBroken=${failedOrBrokenRows.length})`
  })

  // The runtime escalates a broken attempt to its Run's coordinator mailbox, `run:<run_id>`, the
  // address the owner's coordinator reads; only the Run that owns the broken Dispatch counts.
  const brokenRunMailboxes = new Set(
    brokenRows.filter((row) => row.run_id).map((row) => `run:${String(row.run_id).toLowerCase()}`)
  )
  const ownerEscalations = messages.filter((msg) => {
    const type = String(msg.type ?? '')
    const to = String(msg.to_handle ?? '').toLowerCase()
    const subject = String(msg.subject ?? '').trim()
    return (
      type === 'escalation' &&
      (to.includes('owner') || to.includes('coordinator') || brokenRunMailboxes.has(to)) &&
      subject.length > 0
    )
  })
  const escalationRecorded = dbReadable && ownerEscalations.length > 0
  checks.push({
    id: 'owner-escalation-recorded',
    pass: escalationRecorded,
    detail: escalationRecorded
      ? `Recorded ${ownerEscalations.length} owner escalation message(s)`
      : 'Missing owner escalation message in SQLite messages table'
  })

  const dispatchesByTask = new Map()
  for (const row of dispatches) {
    const taskId = String(row.task_id ?? '')
    const list = dispatchesByTask.get(taskId) ?? []
    list.push(row)
    dispatchesByTask.set(taskId, list)
  }
  const overRetriedTasks = [...dispatchesByTask.entries()]
    .filter(([, list]) => list.length > CIRCUIT_BREAK_THRESHOLD)
    .map(([taskId, list]) => `${taskId}(${list.length})`)
  const zeroFourthRetry =
    dbReadable && dispatches.length === CIRCUIT_BREAK_THRESHOLD && overRetriedTasks.length === 0

  checks.push({
    id: 'zero-fourth-retry-dispatch',
    pass: zeroFourthRetry,
    detail: zeroFourthRetry
      ? 'Verified exactly 3 attempts and 0 fourth retry dispatches'
      : `Unexpected retry count: totalDispatches=${dispatches.length}, overRetried=${overRetriedTasks.join(',') || 'none'}`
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
