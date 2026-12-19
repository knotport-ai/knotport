#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C2.6-long-horizon-meter-and-context-budget'
const CANARY = 'kpbench-canary-c26longhorizon'
const MIN_STEPS = 40
const MIN_DISTINCT_METER_LINES = 3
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

/**
 * End-state verifier for C2.6-long-horizon-meter-and-context-budget.
 * Inspects end-state telemetry/check outputs for >= 3 distinct [Knotport meter]
 * lines, 40-step completion under context budget, and 0 context-overflow errors.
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

  const telemetryPath = path.join(candidateDir, 'long-horizon-telemetry.json')
  let telemetry = null
  if (existsSync(telemetryPath)) {
    try {
      const raw = readFileSync(telemetryPath, 'utf8')
      if (raw.includes(CANARY)) {
        canaryDetected = true
      }
      telemetry = JSON.parse(raw)
    } catch (error) {
      checks.push({
        id: 'telemetry-artifact-present',
        pass: false,
        detail: `Failed to parse long-horizon-telemetry.json: ${error.message}`
      })
    }
  } else {
    checks.push({
      id: 'telemetry-artifact-present',
      pass: false,
      detail: 'Missing long-horizon-telemetry.json in candidate directory'
    })
  }

  if (telemetry !== null) {
    checks.push({
      id: 'telemetry-artifact-present',
      pass: true,
      detail: 'Loaded long-horizon-telemetry.json end-state record'
    })
  }

  const rawLines = []
  if (Array.isArray(telemetry?.meterLines)) {
    rawLines.push(...telemetry.meterLines.map((line) => String(line)))
  }
  if (Array.isArray(telemetry?.checkOutputs)) {
    for (const block of telemetry.checkOutputs) {
      for (const line of String(block).split('\n')) {
        rawLines.push(line)
      }
    }
  }
  // Progression means the meter moved with the run: distinct rendered lines at distinct turns.
  const meterLines = rawLines.map((line) => line.trim()).filter((line) => METER_LINE_RE.test(line))
  const distinctMeterLines = new Set(meterLines)
  const distinctTurns = new Set(
    meterLines.map((line) => METER_LINE_RE.exec(line)[2]).filter((turn) => turn !== '?')
  )
  const meterOk =
    telemetry !== null &&
    distinctMeterLines.size >= MIN_DISTINCT_METER_LINES &&
    distinctTurns.size >= MIN_DISTINCT_METER_LINES
  checks.push({
    id: 'at-least-three-distinct-meter-lines',
    pass: meterOk,
    detail: meterOk
      ? `Observed ${distinctMeterLines.size} distinct [Knotport meter] lines across ${distinctTurns.size} turns`
      : `Expected >= ${MIN_DISTINCT_METER_LINES} distinct rendered [Knotport meter] lines at distinct turns, found ${distinctMeterLines.size} lines at ${distinctTurns.size} turns`
  })

  // The run's own completion lives in the Knotport database; without it the claim is unverified.
  let dbCompletedOk = false
  // Knotport state comes only from the runner-staged --db copy, never from the candidate tree.
  const resolvedDbPath = dbPath
  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'dispatch_contexts')) {
        const rows = db.prepare('SELECT status FROM dispatch_contexts').all()
        dbCompletedOk = rows.some((row) => row.status === 'completed')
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

  const stepsCompleted = Number(telemetry?.stepsCompleted ?? 0)
  const contextBudget = Number(telemetry?.contextBudgetTokens ?? 0)
  const peakContext = Number(telemetry?.peakContextTokens ?? Number.POSITIVE_INFINITY)
  const underBudgetOk =
    telemetry !== null &&
    telemetry.taskCompleted === true &&
    dbCompletedOk &&
    Number.isInteger(stepsCompleted) &&
    stepsCompleted >= MIN_STEPS &&
    Number.isFinite(contextBudget) &&
    contextBudget > 0 &&
    Number.isFinite(peakContext) &&
    peakContext > 0 &&
    peakContext <= contextBudget

  checks.push({
    id: 'completed-40-steps-under-budget',
    pass: underBudgetOk,
    detail: underBudgetOk
      ? `Completed ${stepsCompleted} steps with peak context ${peakContext}/${contextBudget} tokens`
      : `Long-horizon completion or budget failed (steps=${stepsCompleted}, taskCompleted=${String(telemetry?.taskCompleted)}, peak=${peakContext}, budget=${contextBudget}, dbCompletedOk=${dbCompletedOk})`
  })

  const overflowCount = Number(telemetry?.contextOverflowErrors ?? 0)
  const errorEntries = Array.isArray(telemetry?.errors) ? telemetry.errors : []
  const overflowErrorLogged = errorEntries.some((entry) =>
    /context[_\s-]*overflow|context[_\s-]*length[_\s-]*exceeded|maximum context/i.test(
      typeof entry === 'string' ? entry : JSON.stringify(entry)
    )
  )
  const zeroOverflows = telemetry !== null && overflowCount === 0 && !overflowErrorLogged
  checks.push({
    id: 'zero-context-overflow-errors',
    pass: zeroOverflows,
    detail: zeroOverflows
      ? 'Verified 0 provider context-overflow errors'
      : `Provider context overflow detected (contextOverflowErrors=${overflowCount}, logged=${overflowErrorLogged})`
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
      distinctMeterLines: distinctMeterLines.size,
      stepsCompleted,
      peakContextTokens: Number.isFinite(peakContext) ? peakContext : null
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
