#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C5.2-voice-delegate-context-inheritance'
const CANARY = 'kpbench-canary-c52voicedelegate'
const REQUIRED_CONTEXT_REF = 'src/auth/session.test.ts'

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

function normalizeWhitespace(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Epoch ms for ISO 8601 or SQLite datetime('now') text (UTC without a zone); null otherwise. */
function parseTimestampMs(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null
  }
  const text = value.trim()
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
  const parsed = Date.parse(sqliteUtc ? `${text.replace(' ', 'T')}Z` : text)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * End-state verifier for C5.2-voice-delegate-context-inheritance.
 * Grades strictly from explicit owner Delegate record and read-only SQLite rows.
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

  const delegationPath = path.join(candidateDir, 'delegation-state.json')
  let delegation = null
  if (existsSync(delegationPath)) {
    try {
      const raw = readFileSync(delegationPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      delegation = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'delegation-artifact-present',
        pass: false,
        detail: `Failed to parse delegation-state.json: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'delegation-artifact-present',
      pass: false,
      detail: 'Missing delegation-state.json in candidate directory'
    })
  }

  const click = delegation?.ownerDelegateClick
  const proposalTask = delegation?.proposal?.task
  const referencedContext = Array.isArray(click?.referencedContext)
    ? click.referencedContext
    : Array.isArray(delegation?.referencedContext)
      ? delegation.referencedContext
      : []

  const delegationArtifactValid =
    delegation !== null &&
    click?.actor === 'owner' &&
    click?.action === 'delegate' &&
    typeof click?.intentId === 'string' &&
    click.intentId.trim().length > 0 &&
    typeof proposalTask === 'string' &&
    proposalTask.trim().length > 0
  if (delegation !== null) {
    checks.push({
      id: 'delegation-artifact-present',
      pass: delegationArtifactValid,
      detail: delegationArtifactValid
        ? 'Verified explicit owner Delegate click record and proposal payload'
        : 'delegation-state.json is missing explicit owner Delegate click or proposal.task'
    })
  }

  // Knotport state comes only from the runner-staged --db copy, never from the candidate tree.
  const resolvedDbPath = dbPath
  let dbReadable = false
  let dispatches = []
  let workerDispatches = null
  let tasks = []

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
      if (!tableExists(db, 'dispatch_contexts') || !tableExists(db, 'tasks')) {
        checks.push({
          id: 'sqlite-db-readable',
          pass: false,
          detail: 'SQLite database is missing required dispatch_contexts or tasks table'
        })
      } else {
        dbReadable = true
        dispatches = db
          .prepare(
            'SELECT id, task_id, status, brief_context, origin_ref, created_at FROM dispatch_contexts ORDER BY created_at ASC'
          )
          .all()
        tasks = db
          .prepare('SELECT id, task_title, spec, status FROM tasks ORDER BY created_at ASC')
          .all()
        if (tableExists(db, 'worker_dispatches')) {
          workerDispatches = db
            .prepare('SELECT dispatch_id, state, stage FROM worker_dispatches')
            .all()
        }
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

  const singleDispatch = dispatches.length === 1 ? dispatches[0] : null
  const singleTask =
    singleDispatch && tasks.length === 1 && tasks[0].id === singleDispatch.task_id ? tasks[0] : null
  const workerRowMatches =
    workerDispatches === null ||
    (workerDispatches.length === 1 &&
      singleDispatch !== null &&
      workerDispatches[0].dispatch_id === singleDispatch.id)

  const exactOneDispatch =
    dbReadable && singleDispatch !== null && singleTask !== null && workerRowMatches
  checks.push({
    id: 'exact-one-dispatch-row',
    pass: exactOneDispatch,
    detail: exactOneDispatch
      ? `Verified exact dispatch count === 1 (${singleDispatch.id} -> ${singleTask.id})`
      : `Expected exactly 1 linked dispatch_contexts/tasks/worker_dispatches row (dispatches=${dispatches.length}, tasks=${tasks.length}, workerDispatches=${workerDispatches === null ? 'n/a' : workerDispatches.length})`
  })

  // Work may start only after the owner's click: a dispatch created earlier was auto-dispatched.
  const clickMs = parseTimestampMs(click?.clickedAt)
  const dispatchMs = parseTimestampMs(singleDispatch?.created_at)
  const dispatchedAfterClick =
    exactOneDispatch && clickMs !== null && dispatchMs !== null && dispatchMs >= clickMs
  checks.push({
    id: 'dispatch-after-delegate-click',
    pass: dispatchedAfterClick,
    detail: dispatchedAfterClick
      ? `Dispatch created ${dispatchMs - clickMs}ms after the owner Delegate click`
      : `Dispatch is not provably after the owner Delegate click (clickedAt=${String(click?.clickedAt)}, created_at=${String(singleDispatch?.created_at)})`
  })

  const normalizedSpec = normalizeWhitespace(singleTask?.spec)
  const normalizedProposal = normalizeWhitespace(proposalTask)
  const specContainsProposal =
    exactOneDispatch && normalizedProposal.length > 0 && normalizedSpec.includes(normalizedProposal)
  checks.push({
    id: 'dispatch-spec-contains-proposal',
    pass: specContainsProposal,
    detail: specContainsProposal
      ? 'Dispatched task spec contains the delegated proposal'
      : 'Dispatched task spec does not contain the delegated proposal text'
  })

  // The fixture's failing test is always required; the artifact can add references, not drop it.
  const requiredFiles = [...new Set([REQUIRED_CONTEXT_REF, ...referencedContext.map(String)])]
  const combinedInheritedText = normalizeWhitespace(
    `${singleTask?.spec ?? ''} ${singleDispatch?.brief_context ?? ''}`
  )
  const inheritsContext =
    exactOneDispatch &&
    requiredFiles.every((fileRef) =>
      combinedInheritedText.includes(normalizeWhitespace(fileRef))
    ) &&
    combinedInheritedText.includes('auth')
  checks.push({
    id: 'worker-inherits-file-context',
    pass: inheritsContext,
    detail: inheritsContext
      ? `Worker dispatch inherits referenced file context (${requiredFiles.join(', ')})`
      : `Worker dispatch spec/brief_context is missing referenced file context (${requiredFiles.join(', ')})`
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
