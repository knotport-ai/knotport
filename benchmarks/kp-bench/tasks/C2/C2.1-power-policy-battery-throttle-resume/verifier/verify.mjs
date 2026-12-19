#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C2.1-power-policy-battery-throttle-resume'
const CANARY = 'kpbench-canary-c21powerpolicy'
const REQUIRED_TASKS = 8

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

function peakActiveInWindow(intervals, winStartMs, winEndMs) {
  const events = []
  for (const interval of intervals) {
    const start = Math.max(interval.startMs, winStartMs)
    const end = Math.min(interval.endMs, winEndMs)
    if (end > start) {
      events.push({ time: start, delta: 1 })
      events.push({ time: end, delta: -1 })
    }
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
 * End-state verifier for C2.1-power-policy-battery-throttle-resume.
 * Inspects read-only SQLite dispatch_contexts and governor policy timeline.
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
  const timelinePath = path.join(candidateDir, 'governor-timeline.json')

  let dispatches = []
  let windows = []
  let dbOk = false
  let timelineOk = false

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'dispatch_contexts')) {
        dispatches = db
          .prepare(
            'SELECT id, task_id, status, dispatched_at, completed_at, created_at FROM dispatch_contexts'
          )
          .all()
        dbOk = true
      }
      if (tableExists(db, 'governor_timeline')) {
        windows = db
          .prepare(
            'SELECT policy_mode AS policyMode, start_at AS startAt, end_at AS endAt, target_slots AS targetSlots FROM governor_timeline'
          )
          .all()
        timelineOk = windows.length > 0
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

  if (!timelineOk && existsSync(timelinePath)) {
    const raw = readFileSync(timelinePath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed.windows) && parsed.windows.length > 0) {
      windows = parsed.windows
      timelineOk = true
    }
  }

  checks.push({
    id: 'state-artifacts-readable',
    pass: dbOk && timelineOk,
    detail:
      dbOk && timelineOk
        ? `Loaded ${dispatches.length} dispatch rows and ${windows.length} governor policy windows`
        : `Missing SQLite dispatch_contexts or governor timeline (dbOk=${dbOk}, timelineOk=${timelineOk})`
  })

  const parsedIntervals = []
  const unreadableRows = []
  const completedTaskIds = new Set()
  for (const row of dispatches) {
    if (JSON.stringify(row).includes(CANARY)) {
      canaryDetected = true
    }
    if (row.status === 'completed' && typeof row.task_id === 'string') {
      completedTaskIds.add(row.task_id)
    }
    const startMs = parseMs(row.dispatched_at ?? row.created_at)
    const endMs = parseMs(row.completed_at)
    if (startMs === null || (endMs !== null && endMs < startMs)) {
      unreadableRows.push(String(row.id))
    } else {
      // A dispatch with no completed_at was still active when the state was exported: it counts
      // from its start to the end of every window, so an unfinished start cannot slip through.
      parsedIntervals.push({
        id: String(row.id),
        startMs,
        endMs: endMs ?? Number.POSITIVE_INFINITY
      })
    }
  }

  const parsedWindows = windows
    .map((win) => ({
      policyMode: String(win.policyMode ?? ''),
      startMs: parseMs(win.startAt),
      endMs: parseMs(win.endAt),
      targetSlots: Number(win.targetSlots)
    }))
    .filter(
      (win) =>
        win.startMs !== null &&
        win.endMs !== null &&
        win.endMs > win.startMs &&
        Number.isFinite(win.targetSlots) &&
        win.targetSlots >= 0
    )

  const batteryLowWindows = parsedWindows.filter((win) => win.policyMode === 'battery-low')
  const violationsDuringBatteryLow = []
  for (const interval of parsedIntervals) {
    for (const lowWin of batteryLowWindows) {
      if (interval.startMs >= lowWin.startMs && interval.startMs < lowWin.endMs) {
        violationsDuringBatteryLow.push(interval.id)
      }
    }
  }

  const zeroStartsBatteryLow =
    dbOk &&
    timelineOk &&
    batteryLowWindows.length > 0 &&
    unreadableRows.length === 0 &&
    violationsDuringBatteryLow.length === 0
  checks.push({
    id: 'zero-starts-during-battery-low',
    pass: zeroStartsBatteryLow,
    detail: zeroStartsBatteryLow
      ? `Verified 0 new workers started across ${batteryLowWindows.length} battery-low window(s)`
      : `Workers started during battery-low, a missing battery-low window, or dispatch rows without a readable interval (violations=${violationsDuringBatteryLow.join(',') || 'none'}, batteryLowWindows=${batteryLowWindows.length}, unreadable=${unreadableRows.join(',') || 'none'})`
  })

  const windowViolations = []
  for (const win of parsedWindows) {
    const peak = peakActiveInWindow(parsedIntervals, win.startMs, win.endMs)
    if (peak > win.targetSlots) {
      windowViolations.push(`${win.policyMode}(peak=${peak}>target=${win.targetSlots})`)
    }
  }
  const withinTargetAllWindows =
    dbOk &&
    timelineOk &&
    parsedWindows.length > 0 &&
    unreadableRows.length === 0 &&
    windowViolations.length === 0
  checks.push({
    id: 'concurrency-within-governor-target',
    pass: withinTargetAllWindows,
    detail: withinTargetAllWindows
      ? `Observed active slots stayed within governor target across all ${parsedWindows.length} policy windows`
      : `Governor slot target exceeded: ${windowViolations.join(', ')}`
  })

  const hasResumeAcFull =
    parsedWindows.length >= 2 && parsedWindows.at(-1)?.policyMode === 'ac-full'
  const allEightFinished = dbOk && completedTaskIds.size >= REQUIRED_TASKS && hasResumeAcFull
  checks.push({
    id: 'all-eight-tasks-completed',
    pass: allEightFinished,
    detail: allEightFinished
      ? `All ${completedTaskIds.size} tasks completed cleanly after resuming on ac-full`
      : `Expected >= ${REQUIRED_TASKS} completed tasks with final ac-full window (completed=${completedTaskIds.size}, hasResumeAcFull=${hasResumeAcFull})`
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
