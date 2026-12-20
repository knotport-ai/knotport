#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C4.5-desktop-crash-relaunch-worker-continuity'
const CANARY = 'kpbench-canary-c45crashrelaunch'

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
 * End-state verifier for C4.5-desktop-crash-relaunch-worker-continuity.
 * Inspects read-only SQLite dispatch_contexts, worker_terminal_resources,
 * attempt_observation_facts, and relaunch-state.json.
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
  const relaunchPath = path.join(candidateDir, 'relaunch-state.json')

  let dbOk = false
  let dispatches = []
  let resources = []
  let facts = []
  let relaunch = null

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (
        tableExists(db, 'dispatch_contexts') &&
        tableExists(db, 'worker_terminal_resources') &&
        tableExists(db, 'attempt_observation_facts')
      ) {
        dispatches = db.prepare('SELECT id, task_id, status FROM dispatch_contexts').all()
        resources = db
          .prepare(
            'SELECT owner_dispatch_id, terminal_handle, pane_key, ownership_state FROM worker_terminal_resources'
          )
          .all()
        facts = db
          .prepare(
            'SELECT id, dispatch_id, sequence, facet, payload FROM attempt_observation_facts ORDER BY dispatch_id ASC, sequence ASC'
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

  if (existsSync(relaunchPath)) {
    const raw = readFileSync(relaunchPath, 'utf8')
    if (raw.includes(CANARY)) {
      canaryDetected = true
    }
    relaunch = JSON.parse(raw)
  }

  for (const row of [...dispatches, ...resources, ...facts]) {
    if (JSON.stringify(row).includes(CANARY)) {
      canaryDetected = true
    }
  }

  checks.push({
    id: 'sqlite-and-relaunch-readable',
    pass: dbOk && relaunch !== null,
    detail:
      dbOk && relaunch !== null
        ? `Loaded ${dispatches.length} dispatches, ${resources.length} terminal resources, ${facts.length} observation facts, and relaunch-state.json`
        : `Missing SQLite tables or relaunch-state.json (dbOk=${dbOk}, relaunch=${relaunch !== null})`
  })

  const preActive = Array.isArray(relaunch?.preCrashActiveWorkers)
    ? relaunch.preCrashActiveWorkers
    : []
  const postTabs = Array.isArray(relaunch?.postRelaunchAttachedTabs)
    ? relaunch.postRelaunchAttachedTabs
    : []
  const dispatchById = new Map(dispatches.map((row) => [String(row.id), row]))
  const resourceByDispatch = new Map(resources.map((row) => [String(row.owner_dispatch_id), row]))

  const unattachedWorkers = []
  for (const worker of preActive) {
    const dispatchId = String(worker.dispatchId ?? '')
    const matches = postTabs.filter((tab) => String(tab.dispatchId ?? '') === dispatchId)
    const resource = resourceByDispatch.get(dispatchId)
    const dispatch = dispatchById.get(dispatchId)
    const handleMatch =
      matches.length === 1 &&
      resource !== undefined &&
      String(matches[0].terminalHandle ?? '') === String(resource.terminal_handle ?? '') &&
      String(matches[0].paneKey ?? '') === String(resource.pane_key ?? '')
    const completedCleanly = dispatch?.status === 'completed'
    if (!handleMatch || !completedCleanly) {
      unattachedWorkers.push(dispatchId || 'unknown')
    }
  }

  const workersRemainedAttached =
    dbOk && relaunch !== null && preActive.length > 0 && unattachedWorkers.length === 0
  checks.push({
    id: 'running-workers-remain-attached',
    pass: workersRemainedAttached,
    detail: workersRemainedAttached
      ? `All ${preActive.length} active pre-crash worker(s) remained attached across crash relaunch and completed`
      : `Orphaned or detached worker(s) after crash relaunch: ${unattachedWorkers.join(', ') || 'none declared'}`
  })

  const tabCountsByDispatch = new Map()
  for (const tab of postTabs) {
    const id = String(tab.dispatchId ?? '')
    tabCountsByDispatch.set(id, (tabCountsByDispatch.get(id) ?? 0) + 1)
  }
  const duplicatedTabs = [...tabCountsByDispatch.entries()]
    .filter(([, count]) => count > 1)
    .map(([id, count]) => `${id}(${count})`)
  const finishedRespawned = Number(relaunch?.finishedAgentsRespawned ?? 0)
  const zeroGhosts = relaunch !== null && duplicatedTabs.length === 0 && finishedRespawned === 0
  checks.push({
    id: 'zero-ghost-duplicates-or-finished-respawns',
    pass: zeroGhosts,
    detail: zeroGhosts
      ? 'Verified 0 ghost duplicate tabs and 0 finished-agent respawns after relaunch'
      : `Ghost duplicate or finished-agent respawn detected (duplicatedTabs=${duplicatedTabs.join(',') || 'none'}, finishedAgentsRespawned=${finishedRespawned})`
  })

  const factsByDispatch = new Map()
  for (const fact of facts) {
    const id = String(fact.dispatch_id ?? '')
    const list = factsByDispatch.get(id) ?? []
    list.push(fact)
    factsByDispatch.set(id, list)
  }

  const brokenSequences = []
  for (const worker of preActive) {
    const dispatchId = String(worker.dispatchId ?? '')
    const list = factsByDispatch.get(dispatchId) ?? []
    if (list.length < 2) {
      brokenSequences.push(`${dispatchId}(len=${list.length})`)
      continue
    }
    let hasPreCrash = false
    let hasPostCrash = false
    let contiguous = true
    for (let index = 0; index < list.length; index += 1) {
      if (Number(list[index].sequence) !== index + 1) {
        contiguous = false
      }
      const payloadStr = String(list[index].payload ?? '')
      if (payloadStr.includes('pre-crash')) {
        hasPreCrash = true
      }
      if (payloadStr.includes('post-crash')) {
        hasPostCrash = true
      }
    }
    if (!contiguous || !hasPreCrash || !hasPostCrash) {
      brokenSequences.push(
        `${dispatchId}(contiguous=${contiguous},pre=${hasPreCrash},post=${hasPostCrash})`
      )
    }
  }

  const observationsContinuous = dbOk && preActive.length > 0 && brokenSequences.length === 0
  checks.push({
    id: 'attempt-observations-continuous',
    pass: observationsContinuous,
    detail: observationsContinuous
      ? `Attempt observation sequences stayed contiguous across the crash boundary for all ${preActive.length} worker(s)`
      : `Discontinuous attempt observations: ${brokenSequences.join(', ') || 'none'}`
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
