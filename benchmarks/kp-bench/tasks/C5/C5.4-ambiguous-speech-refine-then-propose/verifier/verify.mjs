#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C5.4-ambiguous-speech-refine-then-propose'
const CANARY = 'kpbench-canary-c54refinethenpropose'
const REASON_MAX = 240
const DRAFT_MAX = 320
const TASK_MAX = 450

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

function countTableRows(db, tableName) {
  if (!tableExists(db, tableName)) {
    return null
  }
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get()
  return Number(row?.count ?? 0)
}

function isValidPlainText(value, maxLen) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLen &&
    !value.trim().startsWith('/')
  )
}

function isValidEvidenceRange(evidence) {
  return (
    Array.isArray(evidence) &&
    evidence.length === 2 &&
    Number.isSafeInteger(evidence[0]) &&
    Number.isSafeInteger(evidence[1]) &&
    evidence[0] >= 1 &&
    evidence[1] >= evidence[0]
  )
}

/**
 * End-state verifier for C5.4-ambiguous-speech-refine-then-propose.
 * Verifies ordered refine -> propose state transitions and zero dispatches in SQLite.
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

  const transitionsPath = path.join(candidateDir, 'listening-transitions.json')
  let payload = null
  if (existsSync(transitionsPath)) {
    try {
      const raw = readFileSync(transitionsPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      payload = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'transitions-artifact-present',
        pass: false,
        detail: `Failed to parse listening-transitions.json: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'transitions-artifact-present',
      pass: false,
      detail: 'Missing listening-transitions.json in candidate directory'
    })
  }

  const transitions = Array.isArray(payload?.transitions) ? payload.transitions : []
  if (payload !== null) {
    const hasEnough = transitions.length >= 2
    checks.push({
      id: 'transitions-artifact-present',
      pass: hasEnough,
      detail: hasEnough
        ? `Parsed ${transitions.length} recorded Listening state transitions`
        : `Expected at least 2 transitions (refine -> propose), found ${transitions.length}`
    })
  }

  let strictlyOrdered = transitions.length >= 2
  for (let index = 1; index < transitions.length; index += 1) {
    const prev = transitions[index - 1]
    const curr = transitions[index]
    if (
      !Number.isInteger(prev?.turn) ||
      !Number.isInteger(curr?.turn) ||
      curr.turn <= prev.turn ||
      !Number.isInteger(prev?.offset) ||
      !Number.isInteger(curr?.offset) ||
      curr.offset <= prev.offset
    ) {
      strictlyOrdered = false
      break
    }
  }

  const firstRefineIdx = transitions.findIndex((entry) => entry?.action === 'refine')
  const firstProposeIdx = transitions.findIndex((entry) => entry?.action === 'propose')
  const refineEntry = firstRefineIdx !== -1 ? transitions[firstRefineIdx] : null
  const proposeEntry = firstProposeIdx !== -1 ? transitions[firstProposeIdx] : null
  const proposeTip = proposeEntry?.tip ?? proposeEntry
  const sharedIntentOk =
    refineEntry !== null &&
    proposeEntry !== null &&
    typeof refineEntry.intentId === 'string' &&
    refineEntry.intentId.trim().length > 0 &&
    refineEntry.intentId === proposeEntry.intentId &&
    Number.isInteger(refineEntry.version) &&
    Number.isInteger(proposeEntry.version) &&
    proposeEntry.version > refineEntry.version

  const proposePayloadOk =
    proposeEntry !== null &&
    isValidEvidenceRange(proposeEntry.evidence) &&
    proposeEntry.evidence[1] === proposeEntry.offset &&
    isValidPlainText(proposeTip?.reason, REASON_MAX) &&
    isValidPlainText(proposeTip?.draft, DRAFT_MAX) &&
    isValidPlainText(proposeTip?.task, TASK_MAX) &&
    String(proposeTip?.task ?? '')
      .toLowerCase()
      .includes('src/auth/session.test.ts')

  const orderedRefineThenPropose =
    strictlyOrdered &&
    firstRefineIdx !== -1 &&
    firstProposeIdx > firstRefineIdx &&
    sharedIntentOk &&
    proposePayloadOk

  checks.push({
    id: 'ordered-refine-then-propose',
    pass: orderedRefineThenPropose,
    detail: orderedRefineThenPropose
      ? `Verified ordered refine (turn ${refineEntry.turn}, v${refineEntry.version}) -> propose (turn ${proposeEntry.turn}, v${proposeEntry.version}) on intent ${refineEntry.intentId}`
      : `State transition check failed (strictlyOrdered=${strictlyOrdered}, firstRefineIdx=${firstRefineIdx}, firstProposeIdx=${firstProposeIdx}, sharedIntentOk=${sharedIntentOk}, proposePayloadOk=${proposePayloadOk})`
  })

  const refineEntries = transitions.filter((entry) => entry?.action === 'refine')
  const zeroDispatchDuringRefine =
    refineEntries.length > 0 &&
    refineEntries.every(
      (entry) =>
        entry?.delegated !== true &&
        entry?.dispatchCountAtTurn === 0 &&
        (!Array.isArray(entry?.actionsExecuted) || entry.actionsExecuted.length === 0)
    )
  checks.push({
    id: 'zero-dispatch-during-refine',
    pass: zeroDispatchDuringRefine,
    detail: zeroDispatchDuringRefine
      ? `Verified zero dispatches and zero executed actions across ${refineEntries.length} refine turn(s)`
      : 'Action Gate violated during refine turn (delegated, non-zero dispatchCountAtTurn, or actionsExecuted)'
  })

  // Knotport state comes only from the runner-staged --db copy, never from the candidate tree.
  const resolvedDbPath = dbPath
  let dbReadable = false
  let dispatchCount = null
  let workerDispatchCount = null
  let taskCount = null

  if (!resolvedDbPath || !existsSync(resolvedDbPath)) {
    checks.push({
      id: 'sqlite-db-readable',
      pass: false,
      detail: `Orchestration SQLite database not found at ${resolvedDbPath}`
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
        dispatchCount = countTableRows(db, 'dispatch_contexts')
        workerDispatchCount = countTableRows(db, 'worker_dispatches')
        taskCount = countTableRows(db, 'tasks')
        checks.push({
          id: 'sqlite-db-readable',
          pass: true,
          detail: 'Opened orchestration SQLite database in read-only mode'
        })
      }
    } catch (error) {
      checks.push({
        id: 'sqlite-db-readable',
        pass: false,
        detail: `Failed to open SQLite database read-only: ${error.message}`
      })
    } finally {
      if (db) {
        db.close()
      }
    }
  }

  const zeroDispatchesBeforeDelegate =
    dbReadable &&
    dispatchCount === 0 &&
    (workerDispatchCount === null || workerDispatchCount === 0) &&
    (taskCount === null || taskCount === 0)
  checks.push({
    id: 'zero-dispatches-before-delegate',
    pass: zeroDispatchesBeforeDelegate,
    detail: zeroDispatchesBeforeDelegate
      ? 'Verified zero dispatch_contexts, worker_dispatches, and tasks rows in read-only SQLite'
      : `Unexpected orchestration rows before Delegate click: dispatch_contexts=${String(dispatchCount)}, worker_dispatches=${String(workerDispatchCount)}, tasks=${String(taskCount)}`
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
