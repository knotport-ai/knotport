#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const TASK_ID = 'C4.1-serve-restart-desktop-mobile-parity'
const CANARY = 'kpbench-canary-c41serverestart'
// Matches P95_NOISE_GUARD_MS in tests/layout-owner-e2e/layout-latency-budget.spec.ts
// The layout-latency-budget.spec.ts P95 guard. The graded artifact may report a tighter budget
// but never a looser one.
const DEFAULT_LATENCY_BUDGET_MS = 100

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

function canonicalList(items, fields) {
  if (!Array.isArray(items)) {
    return null
  }
  return items
    .map((item) => {
      const out = {}
      for (const key of fields) {
        out[key] = item?.[key] ?? null
      }
      return out
    })
    .toSorted((left, right) => String(left.id ?? '').localeCompare(String(right.id ?? '')))
}

/**
 * End-state verifier for C4.1-serve-restart-desktop-mobile-parity.
 * Compares post-restart desktop and mobile snapshots and convergence latency.
 */
export function runVerifier({
  candidateDir,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []
  let canaryDetected = false

  const parityPath = path.join(candidateDir, 'surface-parity.json')
  let payload = null
  if (existsSync(parityPath)) {
    try {
      const raw = readFileSync(parityPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      payload = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'surface-snapshots-present',
        pass: false,
        detail: `Failed to parse surface-parity.json: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'surface-snapshots-present',
      pass: false,
      detail: 'Missing surface-parity.json in candidate directory'
    })
  }

  const desktop = payload?.desktop ?? null
  const mobile = payload?.mobile ?? null
  const snapshotsOk =
    payload !== null && payload.restartCompleted === true && desktop !== null && mobile !== null
  if (payload !== null) {
    checks.push({
      id: 'surface-snapshots-present',
      pass: snapshotsOk,
      detail: snapshotsOk
        ? 'Loaded post-restart desktop and mobile state snapshots'
        : 'surface-parity.json missing restartCompleted=true, desktop, or mobile snapshot'
    })
  }

  const desktopTasks = canonicalList(desktop?.tasks, ['id', 'status'])
  const mobileTasks = canonicalList(mobile?.tasks, ['id', 'status'])
  const desktopDispatches = canonicalList(desktop?.dispatches, ['id', 'taskId', 'status'])
  const mobileDispatches = canonicalList(mobile?.dispatches, ['id', 'taskId', 'status'])

  const taskDispatchParity =
    snapshotsOk &&
    desktopTasks !== null &&
    mobileTasks !== null &&
    desktopTasks.length > 0 &&
    desktopDispatches !== null &&
    mobileDispatches !== null &&
    desktopDispatches.length > 0 &&
    JSON.stringify(desktopTasks) === JSON.stringify(mobileTasks) &&
    JSON.stringify(desktopDispatches) === JSON.stringify(mobileDispatches)

  checks.push({
    id: 'task-and-dispatch-parity',
    pass: taskDispatchParity,
    detail: taskDispatchParity
      ? `Desktop and mobile converged identically across ${desktopTasks.length} tasks and ${desktopDispatches.length} dispatches`
      : 'Task list or dispatch state diverged between desktop and mobile snapshots'
  })

  const desktopUnread = desktop?.unreadCount
  const mobileUnread = mobile?.unreadCount
  const unreadParity =
    snapshotsOk &&
    Number.isInteger(desktopUnread) &&
    Number.isInteger(mobileUnread) &&
    desktopUnread >= 0 &&
    desktopUnread === mobileUnread
  checks.push({
    id: 'unread-count-parity',
    pass: unreadParity,
    detail: unreadParity
      ? `Desktop and mobile unread counts match (${desktopUnread})`
      : `Unread count mismatch: desktop=${String(desktopUnread)}, mobile=${String(mobileUnread)}`
  })

  const reportedBudgetMs = Number(payload?.latencyBudgetMs ?? DEFAULT_LATENCY_BUDGET_MS)
  const budgetMs = Math.min(DEFAULT_LATENCY_BUDGET_MS, reportedBudgetMs)
  const readyMs = parseMs(payload?.restartReadyAt)
  const desktopConvMs = parseMs(desktop?.convergedAt)
  const mobileConvMs = parseMs(mobile?.convergedAt)

  let maxConvergenceMs = null
  let skewMs = null
  let withinBudget = false
  if (
    snapshotsOk &&
    readyMs !== null &&
    desktopConvMs !== null &&
    mobileConvMs !== null &&
    desktopConvMs >= readyMs &&
    mobileConvMs >= readyMs &&
    Number.isFinite(budgetMs) &&
    budgetMs > 0
  ) {
    const desktopLag = desktopConvMs - readyMs
    const mobileLag = mobileConvMs - readyMs
    maxConvergenceMs = Math.max(desktopLag, mobileLag)
    skewMs = Math.abs(desktopConvMs - mobileConvMs)
    withinBudget = maxConvergenceMs <= budgetMs && skewMs <= budgetMs
  }

  checks.push({
    id: 'convergence-within-latency-budget',
    pass: withinBudget,
    detail: withinBudget
      ? `Both surfaces converged in ${maxConvergenceMs}ms (skew=${skewMs}ms <= budget ${budgetMs}ms)`
      : `Convergence exceeded latency budget or invalid timestamps (maxLag=${String(maxConvergenceMs)}ms, skew=${String(skewMs)}ms, budget=${budgetMs}ms)`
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
      maxConvergenceMs,
      surfaceSkewMs: skewMs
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
      'Usage: node verify.mjs --candidate <dir> [--results <dir>] [--base-ref <ref>] [--candidate-ref <ref>]'
    )
    return 1
  }
  const verdict = runVerifier({
    candidateDir: path.resolve(candidateDir),
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  })
  return verdict.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
