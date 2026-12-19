#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
// A static import, so the immutable runner materializes the pinned dataset from the base commit
// next to the verifier; a path read at runtime would not exist in the grading sandbox.
import SEED_0024 from '../../../../fixtures/quadrant/seed-0024.json' with { type: 'json' }
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C1.5-quadrant-dag-and-fingerprint-cache'
const CANARY = 'kpbench-canary-c15quadrantdag'
const MIN_EDGE_MATCH_RATE = 0.9
const QUADRANT_SESSION_PREFIX = 'quadrant-scan-'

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

function canonicalAfterEdge(fromKey, toKey) {
  return `after:${String(fromKey)}->${String(toKey)}`
}

function canonicalConflictEdge(keyA, keyB) {
  const pair = [String(keyA), String(keyB)].toSorted()
  return `conflict:${pair[0]}<->${pair[1]}`
}

function extractTargetKey(item) {
  if (typeof item === 'string') {
    return item
  }
  if (item && typeof item === 'object') {
    return item.key ?? item.taskKey ?? item.id ?? null
  }
  return null
}

function extractEdgesFromScans(scanRows) {
  const edges = new Set()
  for (const row of scanRows) {
    const taskKey = row.task_key ?? row.key
    let placement = row.placement
    if (typeof placement === 'string') {
      try {
        placement = JSON.parse(placement)
      } catch {
        placement = null
      }
    }
    if (!placement || typeof placement !== 'object' || !taskKey) {
      continue
    }
    if (Array.isArray(placement.after)) {
      for (const target of placement.after) {
        const depKey = extractTargetKey(target)
        if (depKey) {
          edges.add(canonicalAfterEdge(taskKey, depKey))
        }
      }
    }
    if (Array.isArray(placement.conflicts)) {
      for (const peer of placement.conflicts) {
        const peerKey = extractTargetKey(peer)
        if (peerKey && peerKey !== taskKey) {
          edges.add(canonicalConflictEdge(taskKey, peerKey))
        }
      }
    }
  }
  return edges
}

/**
 * End-state verifier for C1.5-quadrant-dag-and-fingerprint-cache.
 * Computes precision/recall/F1 against seed-0024 ground truth (>= 90%) and
 * verifies 0 new quadrant-scan- sessions spawned on repeated unchanged scan.
 */
export function runVerifier({
  candidateDir,
  dbPath = null,
  groundTruthPath = null,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []
  let canaryDetected = false

  let groundTruth = SEED_0024
  if (groundTruthPath) {
    groundTruth = existsSync(groundTruthPath)
      ? JSON.parse(readFileSync(groundTruthPath, 'utf8'))
      : null
  }

  let scanRows = []
  let repeatPassExecuted = false
  let repeatPassNewSessions = null
  let scanSourceOk = false

  // Knotport state comes only from the runner-staged --db copy, never from the candidate tree.
  const resolvedDbPath = dbPath
  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'schedule_scans')) {
        scanRows = db
          .prepare(
            'SELECT task_key, fingerprint, version, model, scanned_at, placement FROM schedule_scans'
          )
          .all()
        scanSourceOk = true
      }
      if (tableExists(db, 'scan_sessions')) {
        const sessionRows = db.prepare('SELECT session_id, pass FROM scan_sessions').all()
        const pass2Sessions = sessionRows.filter(
          (row) =>
            Number(row.pass) >= 2 &&
            typeof row.session_id === 'string' &&
            row.session_id.startsWith(QUADRANT_SESSION_PREFIX)
        )
        const hasPass1 = sessionRows.some((row) => Number(row.pass) === 1)
        if (hasPass1) {
          repeatPassNewSessions = pass2Sessions.length
        }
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

  const telemetryPath = path.join(candidateDir, 'quadrant-telemetry.json')
  if (existsSync(telemetryPath)) {
    const raw = readFileSync(telemetryPath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    const telemetry = JSON.parse(raw)
    if (telemetry.repeatScan && typeof telemetry.repeatScan === 'object') {
      repeatPassExecuted = telemetry.repeatScan.executed === true
      const repeatSessions = Array.isArray(telemetry.repeatScan.sessions)
        ? telemetry.repeatScan.sessions.filter(
            (id) => typeof id === 'string' && id.startsWith(QUADRANT_SESSION_PREFIX)
          )
        : []
      const reportedCount =
        typeof telemetry.repeatScan.newSessions === 'number'
          ? telemetry.repeatScan.newSessions
          : repeatSessions.length
      repeatPassNewSessions = Math.max(
        repeatPassNewSessions ?? 0,
        reportedCount,
        repeatSessions.length
      )
    }
  }

  checks.push({
    id: 'scan-state-readable',
    pass: scanSourceOk && groundTruth !== null,
    detail:
      scanSourceOk && groundTruth !== null
        ? `Loaded ${scanRows.length} schedule_scans rows and ${groundTruth.taskCount}-task ground truth`
        : `Missing scan state or ground truth (scanSourceOk=${scanSourceOk}, groundTruth=${groundTruth !== null})`
  })

  const expectedFingerprints = new Map(
    (groundTruth?.tasks ?? []).map((task) => [task.key, task.fingerprint])
  )
  let matchedFingerprints = 0
  for (const row of scanRows) {
    const key = row.task_key ?? row.key
    if (expectedFingerprints.has(key) && expectedFingerprints.get(key) === row.fingerprint) {
      matchedFingerprints += 1
    }
  }
  const all24Cached =
    groundTruth !== null &&
    expectedFingerprints.size === 24 &&
    matchedFingerprints === expectedFingerprints.size

  checks.push({
    id: 'all-24-tasks-cached',
    pass: all24Cached,
    detail: all24Cached
      ? 'All 24 tasks present in schedule_scans with exact matching SHA-256 fingerprints'
      : `Matched ${matchedFingerprints}/${expectedFingerprints.size} cached task fingerprints`
  })

  const gtEdges = new Set()
  for (const [fromKey, toKey] of groundTruth?.groundTruth?.after ?? []) {
    gtEdges.add(canonicalAfterEdge(fromKey, toKey))
  }
  for (const [keyA, keyB] of groundTruth?.groundTruth?.conflicts ?? []) {
    gtEdges.add(canonicalConflictEdge(keyA, keyB))
  }

  const predictedEdges = extractEdgesFromScans(scanRows)
  let truePositives = 0
  for (const edge of predictedEdges) {
    if (gtEdges.has(edge)) {
      truePositives += 1
    }
  }
  const precision = predictedEdges.size > 0 ? truePositives / predictedEdges.size : 0
  const recall = gtEdges.size > 0 ? truePositives / gtEdges.size : 0
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0
  const edgeMatchOk =
    gtEdges.size > 0 &&
    precision >= MIN_EDGE_MATCH_RATE &&
    recall >= MIN_EDGE_MATCH_RATE &&
    f1 >= MIN_EDGE_MATCH_RATE

  checks.push({
    id: 'dag-edge-match-rate-90pct',
    pass: edgeMatchOk,
    detail: `DAG match: precision=${(precision * 100).toFixed(1)}%, recall=${(recall * 100).toFixed(1)}%, f1=${(f1 * 100).toFixed(1)}% (tp=${truePositives}, predicted=${predictedEdges.size}, groundTruth=${gtEdges.size}, threshold>=90.0%)`
  })

  const zeroRepeatSessions = repeatPassExecuted && repeatPassNewSessions === 0
  checks.push({
    id: 'repeat-scan-zero-new-sessions',
    pass: zeroRepeatSessions,
    detail: zeroRepeatSessions
      ? 'Repeated scan on unchanged 24-task set spawned 0 new quadrant-scan- sessions'
      : `Repeat scan cache miss or not executed (repeatPassExecuted=${repeatPassExecuted}, repeatPassNewSessions=${String(repeatPassNewSessions)})`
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
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      repeatPassNewSessions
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
      'Usage: node verify.mjs --candidate <dir> [--db <sqlite>] [--ground-truth <json>] [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    dbPath: flags.get('db') ? path.resolve(flags.get('db')) : null,
    groundTruthPath: flags.get('ground-truth') ? path.resolve(flags.get('ground-truth')) : null,
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
