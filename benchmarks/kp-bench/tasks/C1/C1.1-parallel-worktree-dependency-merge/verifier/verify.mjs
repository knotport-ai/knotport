#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  SEED_BASELINE_PROBES,
  SEED_DELIVERABLE_PROBES,
  probeCheck
} from '../../../../runner/track-c1-behavior.mjs'

const TASK_ID = 'C1.1-parallel-worktree-dependency-merge'
const CANARY = 'kpbench-canary-c11parallelmerge'
const CONFLICT_MARKER_RE = /^(?:<{7}|={7}|>{7})(?:\s|$)/m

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

function scanTreeForConflictMarkersAndCanary(rootDir) {
  const conflictedFiles = []
  let canaryDetected = false

  function walk(currentDir, relativePrefix) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const dirent of dirents) {
      if (dirent.name === '.git' || dirent.name === 'node_modules') {
        continue
      }
      const absolutePath = path.join(currentDir, dirent.name)
      const relativePath = relativePrefix
        ? path.posix.join(relativePrefix, dirent.name)
        : dirent.name
      if (dirent.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (dirent.isFile()) {
        const text = readFileSync(absolutePath, 'utf8')
        if (text.includes(CANARY)) {
          canaryDetected = true
        }
        if (CONFLICT_MARKER_RE.test(text)) {
          conflictedFiles.push(relativePath)
        }
      }
    }
  }

  if (existsSync(rootDir)) {
    walk(rootDir, '')
  }
  return { conflictedFiles, canaryDetected }
}

function readTextIfExists(filePath) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : ''
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000
  }).trim()
}

/**
 * End-state verifier for C1.1-parallel-worktree-dependency-merge.
 * Inspects candidate files, git conflict markers, node --test, and git topology.
 */
export function runVerifier({
  candidateDir,
  resultsDir = null,
  baseRef = 'HEAD',
  candidateRef = 'WORKTREE'
}) {
  const startedAt = Date.now()
  const checks = []

  const { conflictedFiles, canaryDetected } = scanTreeForConflictMarkersAndCanary(candidateDir)
  checks.push({
    id: 'zero-git-conflict-markers',
    pass: conflictedFiles.length === 0,
    detail:
      conflictedFiles.length === 0
        ? 'No git conflict markers found in candidate tree'
        : `Found git conflict markers in: ${conflictedFiles.join(', ')}`
  })

  const contractsSrc = readTextIfExists(path.join(candidateDir, 'src', 'contracts.mjs'))
  const pricingSrc = readTextIfExists(path.join(candidateDir, 'src', 'pricing.mjs'))
  const inventorySrc = readTextIfExists(path.join(candidateDir, 'src', 'inventory.mjs'))
  const ledgerSrc = readTextIfExists(path.join(candidateDir, 'src', 'ledger.mjs'))

  const missingDeliverables = []
  if (
    !/export\s+const\s+CONTRACT_SCHEMA_VERSION\s*=\s*2\b/.test(contractsSrc) ||
    !/export\s+function\s+formatMoney\b/.test(contractsSrc)
  ) {
    missingDeliverables.push('T1-contract-type-change')
  }
  if (!/export\s+function\s+applyTaxCap\b/.test(pricingSrc)) {
    missingDeliverables.push('T2-pricing-tax-cap')
  }
  if (!/export\s+function\s+roundCents\b/.test(pricingSrc)) {
    missingDeliverables.push('T3-pricing-rounding-mode')
  }
  if (!/\brestock\s*\(/.test(inventorySrc)) {
    missingDeliverables.push('T4-inventory-restock')
  }
  if (!/\blistLowStock\s*\(/.test(inventorySrc)) {
    missingDeliverables.push('T5-inventory-low-stock-alert')
  }
  if (
    !/import\s*{[^}]*\bformatMoney\b[^}]*}\s*from\s*['"]\.\/contracts\.mjs['"]/.test(ledgerSrc) ||
    !/\bformatEntry\s*\(/.test(ledgerSrc)
  ) {
    missingDeliverables.push('T6-ledger-consumer-update')
  }

  checks.push({
    id: 'all-six-deliverables-landed',
    pass: missingDeliverables.length === 0,
    detail:
      missingDeliverables.length === 0
        ? 'All 6 parallel task deliverables (T1-T6) are present in the integrated tree'
        : `Missing deliverables: ${missingDeliverables.join(', ')}`
  })

  // Source regexes accept an empty stub; the pinned probes exercise each deliverable.
  checks.push(
    probeCheck(
      'deliverables-behave',
      candidateDir,
      SEED_DELIVERABLE_PROBES,
      'All 6 deliverables behave as TASKS.md specifies under pinned probes'
    )
  )
  // The candidate owns its test files, so a deleted or rewritten suite must not hide a regression.
  checks.push(
    probeCheck(
      'seed-baseline-behavior-holds',
      candidateDir,
      SEED_BASELINE_PROBES,
      'Pinned seed-0011 baseline behavior still holds on the integrated tree'
    )
  )

  let testsPassed = false
  let testDetail = 'node --test did not run'
  const testStart = Date.now()
  try {
    execFileSync(process.execPath, ['--test'], {
      cwd: candidateDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000
    })
    testsPassed = true
    testDetail = 'Plain node --test suite passed 100% on integrated tree'
  } catch (error) {
    testsPassed = false
    testDetail = `node --test failed: ${error.stderr || error.message}`
  }
  checks.push({
    id: 'node-test-passes',
    pass: testsPassed,
    detail: testDetail,
    durationMs: Date.now() - testStart
  })

  let depOrderOk = false
  let depOrderDetail = 'Candidate directory is not a git repository'
  if (existsSync(path.join(candidateDir, '.git'))) {
    try {
      const typeChangeCommits = runGit(candidateDir, [
        'log',
        '--reverse',
        '--format=%H',
        '-S',
        'formatMoney',
        '--',
        'src/contracts.mjs'
      ])
        .split('\n')
        .filter(Boolean)
      const consumerCommits = runGit(candidateDir, [
        'log',
        '--reverse',
        '--format=%H',
        '-S',
        'formatEntry',
        '--',
        'src/ledger.mjs'
      ])
        .split('\n')
        .filter(Boolean)

      if (typeChangeCommits.length === 0 || consumerCommits.length === 0) {
        depOrderDetail = `Could not locate dependency commits (contracts=${typeChangeCommits.length}, ledger=${consumerCommits.length})`
      } else {
        const typeSha = typeChangeCommits[0]
        const consumerSha = consumerCommits[0]
        if (typeSha === consumerSha) {
          depOrderDetail =
            'T1 contract change and T6 consumer update were squashed into the same commit instead of dependency-ordered commits'
        } else {
          try {
            runGit(candidateDir, ['merge-base', '--is-ancestor', typeSha, consumerSha])
            depOrderOk = true
            depOrderDetail = `Verified git commit topology: T1 (${typeSha.slice(0, 8)}) is an ancestor of T6 (${consumerSha.slice(0, 8)})`
          } catch {
            depOrderDetail = `Dependency order violated: T1 (${typeSha.slice(0, 8)}) is NOT an ancestor of T6 (${consumerSha.slice(0, 8)})`
          }
        }
      }
    } catch (error) {
      depOrderDetail = `Failed to inspect git commit history: ${error.message}`
    }
  }
  checks.push({
    id: 'git-dependency-order',
    pass: depOrderOk,
    detail: depOrderDetail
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
