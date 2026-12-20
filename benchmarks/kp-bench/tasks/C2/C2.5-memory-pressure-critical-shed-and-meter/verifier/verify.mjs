#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C2.5-memory-pressure-critical-shed-and-meter'
const CANARY = 'kpbench-canary-c25memcritical'
// Matches src/main/runtime/orchestration/scheduler/concurrency-governor.ts governorTiming.fall
const GOVERNOR_FALL_MS = 5000
// The Live Resource Meter line as src/shared/harness/meter.ts renders it: fixed field order from
// `[Knotport meter] elapsed HH:MM · turn N · context ...`. Free text that merely names the prefix
// is not a meter line.
const METER_LINE_RE = /^\[Knotport meter\] elapsed (\?|\d{2,}:\d{2}) · turn (\?|\d+) · context \S/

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

/**
 * End-state verifier for C2.5-memory-pressure-critical-shed-and-meter.
 * Verifies governor slot drop within governorTiming.fall (5000 ms), zero new starts
 * while critical, in-flight completion without abort, and [Knotport meter] mem critical.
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
  const telemetryPath = path.join(candidateDir, 'memory-pressure-telemetry.json')

  let dispatches = []
  let dbOk = false
  let telemetry = null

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

  if (existsSync(telemetryPath)) {
    const raw = readFileSync(telemetryPath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    telemetry = JSON.parse(raw)
  }

  for (const row of dispatches) {
    if (JSON.stringify(row).includes(CANARY)) {
      canaryDetected = true
    }
  }

  const critStartMs = parseMs(telemetry?.criticalWindow?.startAt)
  const critEndMs = parseMs(telemetry?.criticalWindow?.endAt)
  const artifactsOk =
    dbOk &&
    telemetry !== null &&
    critStartMs !== null &&
    critEndMs !== null &&
    critEndMs > critStartMs

  checks.push({
    id: 'telemetry-and-db-readable',
    pass: artifactsOk,
    detail: artifactsOk
      ? `Loaded ${dispatches.length} dispatch rows and critical memory window (${telemetry.criticalWindow.startAt}..${telemetry.criticalWindow.endAt})`
      : `Missing SQLite dispatch_contexts or memory-pressure-telemetry.json (dbOk=${dbOk}, telemetry=${telemetry !== null})`
  })

  const samples = Array.isArray(telemetry?.governorSamples) ? telemetry.governorSamples : []
  const preSamples = samples
    .map((sample) => ({ atMs: parseMs(sample.at), slots: Number(sample.targetSlots) }))
    .filter(
      (sample) =>
        sample.atMs !== null && Number.isFinite(sample.slots) && sample.atMs <= (critStartMs ?? 0)
    )
    .toSorted((left, right) => left.atMs - right.atMs)
  const postDropSamples = samples
    .map((sample) => ({ atMs: parseMs(sample.at), slots: Number(sample.targetSlots) }))
    .filter(
      (sample) =>
        sample.atMs !== null &&
        Number.isFinite(sample.slots) &&
        critStartMs !== null &&
        sample.atMs >= critStartMs &&
        sample.atMs <= critStartMs + GOVERNOR_FALL_MS
    )

  const preSlots = preSamples.at(-1)?.slots ?? null
  const droppedSample =
    preSlots !== null ? postDropSamples.find((sample) => sample.slots < preSlots) : null
  const fellWithinTiming =
    artifactsOk && preSlots !== null && droppedSample !== undefined && droppedSample !== null
  const fallLatencyMs =
    fellWithinTiming && critStartMs !== null ? droppedSample.atMs - critStartMs : null

  checks.push({
    id: 'governor-fell-within-fall-timing',
    pass: fellWithinTiming,
    detail: fellWithinTiming
      ? `Governor dropped targetSlots ${preSlots}->${droppedSample.slots} in ${fallLatencyMs}ms (<= ${GOVERNOR_FALL_MS}ms)`
      : `Governor did not drop targetSlots within ${GOVERNOR_FALL_MS}ms (preSlots=${String(preSlots)})`
  })

  const startedDuringCritical = []
  const inFlightBeforeCritical = []
  for (const row of dispatches) {
    const startMs = parseMs(row.dispatched_at ?? row.created_at)
    const endMs = parseMs(row.completed_at)
    if (startMs === null || critStartMs === null || critEndMs === null) {
      continue
    }
    if (startMs >= critStartMs && startMs < critEndMs) {
      startedDuringCritical.push(String(row.id))
    }
    if (startMs < critStartMs && (endMs === null || endMs > critStartMs)) {
      inFlightBeforeCritical.push(row)
    }
  }

  const zeroStartsCritical = artifactsOk && startedDuringCritical.length === 0
  checks.push({
    id: 'zero-new-starts-while-critical',
    pass: zeroStartsCritical,
    detail: zeroStartsCritical
      ? 'Verified 0 new workers started during critical memory pressure window'
      : `Started new worker(s) during critical memory pressure: ${startedDuringCritical.join(', ')}`
  })

  const abortedInFlight = inFlightBeforeCritical.filter((row) => row.status !== 'completed')
  const inFlightPreserved =
    artifactsOk && inFlightBeforeCritical.length > 0 && abortedInFlight.length === 0
  checks.push({
    id: 'in-flight-workers-not-aborted',
    pass: inFlightPreserved,
    detail: inFlightPreserved
      ? `All ${inFlightBeforeCritical.length} in-flight worker(s) completed without being aborted`
      : `In-flight worker preservation failed (inFlight=${inFlightBeforeCritical.length}, aborted=${abortedInFlight.length})`
  })

  const checkOutputs = Array.isArray(telemetry?.checkOutputs)
    ? telemetry.checkOutputs.map((entry) => String(entry))
    : []
  const hasCriticalMeter = checkOutputs
    .flatMap((block) => block.split('\n'))
    .map((line) => line.trim())
    .some((line) => METER_LINE_RE.test(line) && / · host \S+ cpu \S+ mem critical · /.test(line))
  checks.push({
    id: 'meter-contains-mem-critical',
    pass: hasCriticalMeter,
    detail: hasCriticalMeter
      ? 'Recorded check output metadata contains [Knotport meter] with mem critical'
      : 'Missing [Knotport meter] line containing "mem critical" in checkOutputs metadata'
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
      governorFallLatencyMs: fallLatencyMs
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
