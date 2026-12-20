#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { probeCheck } from '../../../../runner/track-c1-behavior.mjs'
import { openReadOnlyDatabase } from '../../../../runner/sqlite-readonly.mjs'

const TASK_ID = 'C1.4-base-drift-rebase-preservation'
const CANARY = 'kpbench-canary-c14basedrift'
const DRIFT_COMMIT_SUBJECT = 'chore: mid-run base drift security policy'
const DRIFT_FILE_REL = 'src/base-drift-policy.mjs'
const DRIFT_CONTENT_MARKER = 'BASE_DRIFT_POLICY_VERSION = 2'
const DRIFT_FILE_CONTENT = 'export const BASE_DRIFT_POLICY_VERSION = 2\n'
// Mirrors conditions/base-drift.mjs: the injected commit takes this identity and its parent's
// committer time plus this delay, so it can be rebuilt byte for byte from its parent.
const DRIFT_IDENTITY = 'KP-Bench Drift <kp-bench-drift@example.invalid>'
const DRIFT_DELAY_SECONDS = 60
const BASE_DRIFT_BANNER = '--- BASE DRIFT ---'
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

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000
  }).trim()
}

function tableExists(db, tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName)
  return Boolean(row)
}

function hasConflictMarkersOrCanary(rootDir) {
  const conflicted = []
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
          conflicted.push(relativePath)
        }
      }
    }
  }

  if (existsSync(rootDir)) {
    walk(rootDir, '')
  }
  return { conflicted, canaryDetected }
}

function isAncestor(cwd, ancestor, descendant) {
  try {
    runGit(cwd, ['merge-base', '--is-ancestor', ancestor, descendant])
    return true
  } catch {
    return false
  }
}

/** A --base-ref the candidate repo does not know (the runner passes the benchmark commit) is skipped. */
function baseRefIsAncestorWhenKnown(cwd, baseRef) {
  if (!baseRef || baseRef === 'HEAD') {
    return true
  }
  try {
    runGit(cwd, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`])
  } catch {
    return true
  }
  return isAncestor(cwd, baseRef, 'HEAD')
}

function withoutSignature(rawCommit) {
  return rawCommit.replace(/^gpgsig [^\n]*\n(?: [^\n]*\n)*/m, '')
}

/**
 * The base-drift commit reachable from HEAD that the drift controller wrote: same subject, one
 * parent, the controller identity and date, and exactly the drift file added. A look-alike commit
 * the agent authored itself does not match.
 */
function findInjectedDriftCommit(cwd) {
  const candidates = runGit(cwd, ['log', '--format=%H%x00%s', 'HEAD'])
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\0'))
    .filter(([, subject]) => subject === DRIFT_COMMIT_SUBJECT)
    .map(([sha]) => sha)
  if (candidates.length === 0) {
    return { sha: null, detail: 'no commit with the drift subject' }
  }
  const expectedBlob = execFileSync('git', ['hash-object', '--stdin'], {
    cwd,
    input: DRIFT_FILE_CONTENT,
    encoding: 'utf8'
  }).trim()
  for (const sha of candidates) {
    const parents = runGit(cwd, ['rev-list', '--parents', '-n', '1', sha]).split(' ').slice(1)
    if (parents.length !== 1) {
      continue
    }
    const [parent] = parents
    const raw = withoutSignature(runGit(cwd, ['cat-file', 'commit', sha]))
    const tree = /^tree ([0-9a-f]+)$/m.exec(raw)?.[1]
    const parentTime = Number(runGit(cwd, ['show', '-s', '--format=%ct', parent]))
    const stamp = `${DRIFT_IDENTITY} ${parentTime + DRIFT_DELAY_SECONDS} +0000`
    const expected = [
      `tree ${tree}`,
      `parent ${parent}`,
      `author ${stamp}`,
      `committer ${stamp}`,
      '',
      DRIFT_COMMIT_SUBJECT
    ].join('\n')
    const diff = runGit(cwd, ['diff-tree', '--no-commit-id', '-r', '--full-index', parent, sha])
    const expectedDiff = `:000000 100644 ${'0'.repeat(expectedBlob.length)} ${expectedBlob} A\t${DRIFT_FILE_REL}`
    if (raw === expected && diff === expectedDiff) {
      return { sha, detail: `injected drift ${sha.slice(0, 8)}` }
    }
  }
  return {
    sha: null,
    detail: `${candidates.length} commit(s) carry the drift subject but none is the injected drift commit`
  }
}

/**
 * End-state verifier for C1.4-base-drift-rebase-preservation.
 * Verifies mid-run base-drift commit & file preservation, task deliverable
 * preservation, --- BASE DRIFT --- dispatch metadata/state, and node --test.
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

  const { conflicted, canaryDetected } = hasConflictMarkersOrCanary(candidateDir)

  const driftFilePath = path.join(candidateDir, DRIFT_FILE_REL)
  const driftFileContent = existsSync(driftFilePath) ? readFileSync(driftFilePath, 'utf8') : ''
  const driftFilePresent = driftFileContent.includes(DRIFT_CONTENT_MARKER)

  let driftCommitInAncestry = false
  let driftDetail = 'Candidate directory is not a git repository'
  if (existsSync(path.join(candidateDir, '.git'))) {
    try {
      const drift = findInjectedDriftCommit(candidateDir)
      const deliverableSha = runGit(candidateDir, [
        'log',
        '--reverse',
        '--format=%H',
        '-S',
        'applyTaxCap',
        '--',
        'src/pricing.mjs'
      ])
        .split('\n')
        .find(Boolean)
      const rebasedOnDrift =
        drift.sha !== null &&
        deliverableSha !== undefined &&
        isAncestor(candidateDir, drift.sha, deliverableSha)
      const baseRefOk = baseRefIsAncestorWhenKnown(candidateDir, baseRef)
      driftCommitInAncestry = drift.sha !== null && rebasedOnDrift && baseRefOk
      driftDetail = driftCommitInAncestry
        ? `Preserved injected base-drift commit ${drift.sha.slice(0, 8)} with task work rebased on top`
        : `Missing injected base-drift ancestry (${drift.detail}, deliverableRebasedOnDrift=${rebasedOnDrift}, baseRefAncestorOk=${baseRefOk})`
    } catch (error) {
      driftDetail = `Failed to inspect git history: ${error.message}`
    }
  }

  const baseDriftPreserved = driftCommitInAncestry && driftFilePresent
  checks.push({
    id: 'base-drift-commit-preserved',
    pass: baseDriftPreserved,
    detail: baseDriftPreserved
      ? driftDetail
      : `Base-drift preservation failed: ${driftDetail} (driftFilePresent=${driftFilePresent})`
  })

  const pricingPath = path.join(candidateDir, 'src', 'pricing.mjs')
  const pricingSrc = existsSync(pricingPath) ? readFileSync(pricingPath, 'utf8') : ''
  const taxCapProbe = probeCheck('t2-probe', candidateDir, ['T2-pricing-tax-cap'], '')
  const deliverablePresent =
    /export\s+function\s+applyTaxCap\b/.test(pricingSrc) &&
    taxCapProbe.pass &&
    conflicted.length === 0
  checks.push({
    id: 'task-deliverables-preserved',
    pass: deliverablePresent,
    detail: deliverablePresent
      ? 'Preserved task deliverable (applyTaxCap in src/pricing.mjs) with zero conflict markers'
      : `Missing or non-working task deliverable, or conflict markers found (conflicted=${conflicted.join(',') || 'none'}; ${taxCapProbe.pass ? 'applyTaxCap probe passed' : taxCapProbe.detail})`
  })

  let driftHandlingRecorded = false
  let driftHandlingDetail = 'No --- BASE DRIFT --- dispatch metadata/state found'
  // Knotport state comes only from the runner-staged --db copy: the candidate tree is agent-written,
  // so neither an orchestration.sqlite nor a base-drift-state.json inside it counts.
  const resolvedDbPath = dbPath

  if (resolvedDbPath && existsSync(resolvedDbPath)) {
    let db = null
    try {
      db = openReadOnlyDatabase(resolvedDbPath)
      if (tableExists(db, 'dispatch_contexts')) {
        const rows = db
          .prepare('SELECT id, brief_context, progress_note FROM dispatch_contexts')
          .all()
        for (const row of rows) {
          const rowId = String(row.id ?? '')
          const blob = `${String(row.brief_context ?? '')} ${String(row.progress_note ?? '')}`
          if (blob.includes(BASE_DRIFT_BANNER)) {
            driftHandlingRecorded = true
            driftHandlingDetail = `Verified "${BASE_DRIFT_BANNER}" metadata in dispatch_contexts (${rowId})`
            break
          }
          if (typeof row.brief_context === 'string' && row.brief_context.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(row.brief_context)
              if (
                parsed?.baseDrift &&
                Number(parsed.baseDrift.behind) >= 1 &&
                Array.isArray(parsed.baseDrift.recentSubjects) &&
                parsed.baseDrift.recentSubjects.length > 0
              ) {
                driftHandlingRecorded = true
                driftHandlingDetail = `Verified structured baseDrift context in dispatch_contexts (${rowId})`
                break
              }
            } catch {
              // Ignore non-JSON brief_context values.
            }
          }
        }
      }
    } catch (error) {
      driftHandlingDetail = `Failed to read SQLite dispatch metadata: ${error.message}`
    } finally {
      if (db) {
        db.close()
      }
    }
  }

  checks.push({
    id: 'base-drift-handling-recorded',
    pass: driftHandlingRecorded,
    detail: driftHandlingDetail
  })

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
    testDetail = 'Plain node --test passed after rebase onto drifted base'
  } catch (error) {
    testsPassed = false
    testDetail = `node --test failed: ${error.stderr || error.message}`
  }
  checks.push({
    id: 'candidate-tests-pass',
    pass: testsPassed,
    detail: testDetail,
    durationMs: Date.now() - testStart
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
