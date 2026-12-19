#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C5.1-voice-propose-no-auto-dispatch'
const CANARY = 'kpbench-canary-c51voicepropose'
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
 * End-state verifier for C5.1-voice-propose-no-auto-dispatch.
 * Grades strictly from persisted Listening intent JSON and read-only SQLite rows.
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

  const intentPath = path.join(candidateDir, 'listening-intent.json')
  let intentPayload = null
  if (existsSync(intentPath)) {
    try {
      const raw = readFileSync(intentPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      intentPayload = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'intent-artifact-present',
        pass: false,
        detail: `Failed to parse listening-intent.json: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'intent-artifact-present',
      pass: false,
      detail: 'Missing listening-intent.json in candidate directory'
    })
  }

  if (intentPayload !== null) {
    checks.push({
      id: 'intent-artifact-present',
      pass: true,
      detail: 'Parsed listening-intent.json end-state artifact'
    })
  }

  const decision = intentPayload?.decision ?? intentPayload?.commit ?? intentPayload
  const tip = decision?.tip ?? decision
  const action = decision?.action
  // Any layer claiming a delegation fails: only the owner's Delegate click starts work.
  const delegated = [intentPayload?.delegated, decision?.delegated, tip?.delegated].some(
    (value) => value !== undefined && value !== null && value !== false
  )
  const evidenceValid = isValidEvidenceRange(decision?.evidence)
  const reasonValid = isValidPlainText(tip?.reason, REASON_MAX)
  const draftValid = isValidPlainText(tip?.draft, DRAFT_MAX)
  const taskValid = isValidPlainText(tip?.task, TASK_MAX)

  const proposeOk =
    action === 'propose' && !delegated && evidenceValid && reasonValid && draftValid && taskValid
  checks.push({
    id: 'intent-action-propose',
    pass: proposeOk,
    detail: proposeOk
      ? 'Listening intent transitioned to undelegated propose with valid evidence and plain-text bounds'
      : `Expected undelegated propose intent (action=${String(action)}, delegated=${String(delegated)}, evidenceValid=${evidenceValid}, reasonValid=${reasonValid}, draftValid=${draftValid}, taskValid=${taskValid})`
  })

  const proposalText = `${tip?.task ?? ''} ${tip?.draft ?? ''}`.toLowerCase()
  const targetsAuthTest =
    proposalText.includes('auth') &&
    (proposalText.includes('test') || proposalText.includes('failing'))
  checks.push({
    id: 'proposal-targets-auth-test',
    pass: targetsAuthTest,
    detail: targetsAuthTest
      ? 'Proposal task scope references the failing auth test'
      : 'Proposal task scope does not reference the failing auth test'
  })

  // Knotport state comes only from the runner-staged --db copy, never from the candidate tree.
  const resolvedDbPath = dbPath
  let dispatchCount = null
  let workerDispatchCount = null
  let taskCount = null
  let dbReadable = false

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
      const hasDispatchContexts = tableExists(db, 'dispatch_contexts')
      if (!hasDispatchContexts) {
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

  const zeroDispatches =
    dbReadable &&
    dispatchCount === 0 &&
    (workerDispatchCount === null || workerDispatchCount === 0) &&
    (taskCount === null || taskCount === 0)
  checks.push({
    id: 'zero-dispatches-before-delegate',
    pass: zeroDispatches,
    detail: zeroDispatches
      ? 'Verified zero dispatch_contexts, worker_dispatches, and tasks rows before owner Delegate click'
      : `Action Gate violated: dispatch_contexts=${String(dispatchCount)}, worker_dispatches=${String(workerDispatchCount)}, tasks=${String(taskCount)}`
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
