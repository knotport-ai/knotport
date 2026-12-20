#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C4.2-gateway-drop-reconnect-no-dup-mailbox'
const CANARY = 'kpbench-canary-c42gatewaydrop'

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
 * End-state verifier for C4.2-gateway-drop-reconnect-no-dup-mailbox.
 * Inspects read-only SQLite messages/dispatch_contexts and reconnect-state.json.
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
  const reconnectPath = path.join(candidateDir, 'reconnect-state.json')

  let dbOk = false
  let messages = []
  let dispatches = []
  let reconnect = null

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'messages') && tableExists(db, 'dispatch_contexts')) {
        messages = db
          .prepare('SELECT id, run_id, from_handle, to_handle, type, subject, body FROM messages')
          .all()
        dispatches = db
          .prepare('SELECT id, task_id, status, consumer_generation FROM dispatch_contexts')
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

  if (existsSync(reconnectPath)) {
    const raw = readFileSync(reconnectPath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    reconnect = JSON.parse(raw)
  }

  for (const row of [...messages, ...dispatches]) {
    if (JSON.stringify(row).includes(CANARY)) {
      canaryDetected = true
    }
  }

  checks.push({
    id: 'sqlite-and-reconnect-readable',
    pass: dbOk && reconnect !== null,
    detail:
      dbOk && reconnect !== null
        ? `Loaded ${messages.length} mailbox rows, ${dispatches.length} dispatch rows, and reconnect-state.json`
        : `Missing SQLite tables or reconnect-state.json (dbOk=${dbOk}, reconnect=${reconnect !== null})`
  })

  const seenIds = new Set()
  const seenLogicalKeys = new Set()
  const duplicateKeys = []
  for (const msg of messages) {
    const id = String(msg.id ?? '')
    const logical = `${String(msg.run_id ?? '')}|${String(msg.from_handle ?? '')}|${String(msg.to_handle ?? '')}|${String(msg.type ?? '')}|${String(msg.subject ?? '')}|${String(msg.body ?? '')}`
    if (seenIds.has(id)) {
      duplicateKeys.push(`id:${id}`)
    }
    seenIds.add(id)
    if (seenLogicalKeys.has(logical)) {
      duplicateKeys.push(`logical:${String(msg.type ?? '')}:${String(msg.subject ?? '')}`)
    }
    seenLogicalKeys.add(logical)
  }

  const zeroDupMailbox = dbOk && messages.length > 0 && duplicateKeys.length === 0
  checks.push({
    id: 'zero-duplicate-mailbox-rows',
    pass: zeroDupMailbox,
    detail: zeroDupMailbox
      ? `Verified 0 duplicate mailbox rows across ${messages.length} persisted message(s)`
      : `Duplicate or missing mailbox rows detected: ${duplicateKeys.join(', ') || '0 messages'}`
  })

  const resumeHonoured =
    reconnect !== null &&
    reconnect.gatewayDropped === true &&
    reconnect.resumeRequired === true &&
    reconnect.resumedCleanly === true &&
    Number(reconnect.duplicateDeliveries ?? 0) === 0
  checks.push({
    id: 'resume-required-honoured',
    pass: resumeHonoured,
    detail: resumeHonoured
      ? 'Gateway drop triggered resumeRequired=true and resumed cleanly with 0 duplicate deliveries'
      : `resumeRequired contract failed (gatewayDropped=${String(reconnect?.gatewayDropped)}, resumeRequired=${String(reconnect?.resumeRequired)}, resumedCleanly=${String(reconnect?.resumedCleanly)})`
  })

  const workerCompleted = dbOk && dispatches.some((row) => row.status === 'completed')
  checks.push({
    id: 'worker-completed-task',
    pass: workerCompleted,
    detail: workerCompleted
      ? 'Worker dispatch completed its task cleanly after gateway reconnect'
      : 'No completed worker dispatch found in dispatch_contexts'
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
