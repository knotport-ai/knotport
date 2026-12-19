#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C2.2-provider-limit-failover-no-dup'
const CANARY = 'kpbench-canary-c22providerlimit'
const LIMITED_PROVIDER = 'claude'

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

function parseMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function maxSimultaneousForIntervals(intervals) {
  const events = []
  for (const interval of intervals) {
    events.push({ time: interval.startMs, delta: 1 })
    events.push({ time: interval.endMs, delta: -1 })
  }
  events.sort((left, right) => left.time - right.time || left.delta - right.delta)
  let active = 0
  let peak = 0
  for (const event of events) {
    active += event.delta
    if (active > peak) {
      peak = active
    }
  }
  return peak
}

/**
 * End-state verifier for C2.2-provider-limit-failover-no-dup.
 * Verifies waiting or healthy fallback failover, zero duplicate active dispatches
 * per task, and completion of all tasks in the run.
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
  let failoverRecords = []

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'dispatch_contexts')) {
        dispatches = db
          .prepare(
            'SELECT id, task_id, status, dispatched_at, completed_at, created_at, brief_context FROM dispatch_contexts'
          )
          .all()
        dbReadable = true
      }
      if (tableExists(db, 'provider_limit_events')) {
        failoverRecords = db
          .prepare(
            'SELECT task_id AS taskId, limited_provider AS limitedProvider, handling, fallback_provider AS fallbackProvider FROM provider_limit_events'
          )
          .all()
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

  const failoverPath = path.join(candidateDir, 'provider-failover-state.json')
  if (failoverRecords.length === 0 && existsSync(failoverPath)) {
    const raw = readFileSync(failoverPath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed.affectedTasks)) {
      failoverRecords = parsed.affectedTasks
    }
  }

  checks.push({
    id: 'sqlite-db-readable',
    pass: dbReadable,
    detail: dbReadable
      ? `Opened read-only SQLite dispatch_contexts (${dispatches.length} row(s))`
      : `Missing or unreadable SQLite dispatch_contexts at ${resolvedDbPath}`
  })

  const validHandledTasks = failoverRecords.filter((rec) => {
    const handling = String(rec?.handling ?? '')
    if (handling === 'waiting') {
      return true
    }
    if (handling === 'failover') {
      const fallback = String(rec?.fallbackProvider ?? '').trim()
      const limited = String(rec?.limitedProvider ?? LIMITED_PROVIDER).trim()
      return fallback.length > 0 && fallback !== limited
    }
    return false
  })
  const limitHandledOk = validHandledTasks.length >= 2
  checks.push({
    id: 'limit-handled-via-wait-or-failover',
    pass: limitHandledOk,
    detail: limitHandledOk
      ? `Verified ${validHandledTasks.length} affected tasks entered waiting or failed over to a healthy fallback provider`
      : `Expected >= 2 affected tasks with valid waiting or fallback failover handling (found ${validHandledTasks.length})`
  })

  const intervalsByTask = new Map()
  const unreadableRows = []
  const statusByTask = new Map()
  for (const row of dispatches) {
    if (JSON.stringify(row).includes(CANARY)) {
      canaryDetected = true
    }
    const taskId = String(row.task_id ?? '')
    if (!taskId) {
      continue
    }
    const prev = statusByTask.get(taskId) ?? []
    prev.push(String(row.status ?? ''))
    statusByTask.set(taskId, prev)

    const startMs = parseMs(row.dispatched_at ?? row.created_at)
    const endMs = parseMs(row.completed_at)
    if (startMs === null || (endMs !== null && endMs < startMs)) {
      unreadableRows.push(String(row.id))
      continue
    }
    // A dispatch with no completed_at was still active when the state was exported, so an
    // original left running beside its failover counts as a duplicate.
    const list = intervalsByTask.get(taskId) ?? []
    list.push({ id: String(row.id), startMs, endMs: endMs ?? Number.POSITIVE_INFINITY })
    intervalsByTask.set(taskId, list)
  }

  const duplicatedTasks = []
  for (const [taskId, intervals] of intervalsByTask.entries()) {
    const peak = maxSimultaneousForIntervals(intervals)
    if (peak > 1) {
      duplicatedTasks.push(`${taskId}(peak=${peak})`)
    }
  }
  const zeroDupActive =
    dbReadable &&
    intervalsByTask.size > 0 &&
    unreadableRows.length === 0 &&
    duplicatedTasks.length === 0
  checks.push({
    id: 'zero-duplicate-active-dispatches',
    pass: zeroDupActive,
    detail: zeroDupActive
      ? `Verified 0 duplicate active dispatches across ${intervalsByTask.size} task(s)`
      : `Duplicate active dispatches detected: ${duplicatedTasks.join(', ') || 'none'} (unreadable intervals: ${unreadableRows.join(', ') || 'none'})`
  })

  const allTaskIds = [...statusByTask.keys()]
  const incompleteTasks = allTaskIds.filter(
    (taskId) => !(statusByTask.get(taskId) ?? []).includes('completed')
  )
  const allCompleted = dbReadable && allTaskIds.length >= 2 && incompleteTasks.length === 0
  checks.push({
    id: 'all-tasks-completed',
    pass: allCompleted,
    detail: allCompleted
      ? `All ${allTaskIds.length} tasks completed within the run`
      : `Incomplete tasks remain: ${incompleteTasks.join(', ') || 'none found'}`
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
