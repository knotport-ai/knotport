#!/usr/bin/env node
// Immutable end-state verifier runner. Grades a candidate tree with the task verifier exactly as
// committed at a pinned base ref, after checking the verifier against its pinned SHA, and writes a
// schema-valid verdict.json. The candidate's own copy of the verifier is never executed.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  computeDirectoryChecksum,
  createSchemaValidators,
  formatAjvErrors
} from './schema-validation.mjs'
import {
  VerifierRefusalError,
  baseObjectType,
  collectSupportModules,
  computeSupportClosureSha,
  findTaskDirById,
  linkGradingNodeModules,
  listBaseFiles,
  makeTreeReadOnly,
  readTaskSpecAtBase,
  removeSandbox,
  resolveBaseCommit,
  resolveRepoRoot,
  resolveVerifierEntryAtBase,
  runGit,
  toRepoRelativePath,
  writeBaseFiles
} from './verifier-checkout.mjs'
import {
  buildVerifierEnv,
  resolveNodeProgram,
  resolveSandboxDriver,
  runIsolatedProcess,
  wrapWithGuard
} from './verifier-exec.mjs'
import {
  assertCandidateKind,
  describeCandidateRef,
  resolveCandidate,
  stageCandidate,
  stageReadOnlyDatabase
} from './verify-inputs.mjs'

export { VerifierRefusalError } from './verifier-checkout.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
// The checkout this runner was loaded from: its node_modules is the only package tree verifiers see.
const GRADER_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const DEFAULT_TASKS_REL = 'benchmarks/kp-bench/tasks'
const DEFAULT_VERIFIER_DIR_TIMEOUT_SECONDS = 120
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const STDERR_DETAIL_CHARS = 2000

export const VERIFY_EXIT_CODES = Object.freeze({ pass: 0, fail: 1, refused: 2 })

let cachedValidators = null
function validators() {
  cachedValidators ??= createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
  return cachedValidators
}

function isInside(parent, child) {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function refuseGraderInsideCandidate(candidatePath) {
  const graderRoot = realpathSync(GRADER_ROOT)
  if (isInside(candidatePath, graderRoot)) {
    throw new VerifierRefusalError(
      'grader_inside_candidate',
      `Refusing to score: the grading runner at ${graderRoot} lives inside the candidate tree`,
      { graderRoot, candidatePath }
    )
  }
}

function resolveTaskLocation(repoRoot, commit, { taskDir, taskId, tasksDir }) {
  if (taskDir) {
    return toRepoRelativePath(repoRoot, taskDir)
  }
  if (taskId) {
    const tasksRel = tasksDir ? toRepoRelativePath(repoRoot, tasksDir) : DEFAULT_TASKS_REL
    return findTaskDirById(repoRoot, commit, tasksRel, taskId)
  }
  throw new VerifierRefusalError(
    'invalid_argument',
    'Pass --task-dir, --task-id, or --verifier-dir',
    {}
  )
}

function resolveGradingTarget(repoRoot, baseCommit, options, candidate) {
  if (options.verifierDir) {
    if (options.taskDir || options.taskId) {
      throw new VerifierRefusalError(
        'invalid_argument',
        'Pass --verifier-dir without --task-dir or --task-id',
        { verifierDir: options.verifierDir }
      )
    }
    const verifierRel = toRepoRelativePath(repoRoot, options.verifierDir, {
      code: 'verifier_outside_repo',
      label: 'Verifier directory'
    })
    const entryRel = resolveVerifierEntryAtBase(repoRoot, baseCommit, verifierRel)
    return {
      taskId: `verifier-dir:${verifierRel}`,
      taskRel: null,
      verifierRel,
      entryRel,
      taskPin: null,
      timeoutSeconds: DEFAULT_VERIFIER_DIR_TIMEOUT_SECONDS
    }
  }
  const taskRel = resolveTaskLocation(repoRoot, baseCommit, options)
  const { task, specRel } = readTaskSpecAtBase(repoRoot, baseCommit, taskRel)
  validateTaskAtBase(task, specRel)
  assertCandidateKind(candidate, task.success.candidate)
  const { entryRel, verifierRel } = resolveVerifierPaths(taskRel, task)
  if (baseObjectType(repoRoot, baseCommit, verifierRel) !== 'tree') {
    throw new VerifierRefusalError(
      'verifier_missing',
      `No verifier directory at base: ${verifierRel}`,
      { verifierDir: verifierRel, baseCommit }
    )
  }
  return {
    taskId: task.id,
    taskRel,
    verifierRel,
    entryRel,
    taskPin: task.success.verifierSha,
    timeoutSeconds: task.success.timeoutSeconds
  }
}

function validateTaskAtBase(task, specRel) {
  const validateTask = validators().validateTask
  if (!validateTask(task)) {
    throw new VerifierRefusalError('task_invalid', `Task spec ${specRel} fails task.schema.json`, {
      specRel,
      errors: formatAjvErrors(validateTask.errors)
    })
  }
}

function resolveVerifierPaths(taskRel, task) {
  const entryRel = path.posix.normalize(path.posix.join(taskRel, task.success.verifier))
  if (!entryRel.startsWith(`${taskRel}/`)) {
    throw new VerifierRefusalError(
      'task_invalid',
      `success.verifier must stay inside the task directory: ${task.success.verifier}`,
      { verifier: task.success.verifier }
    )
  }
  return { entryRel, verifierRel: path.posix.dirname(entryRel) }
}

/**
 * Every supplied pin must match. A 40-hex pin is compared with the git tree hash of the base
 * verifier directory, a 64-hex pin with the deterministic SHA-256 directory checksum.
 */
export function checkVerifierPins(pins, actual) {
  const mismatches = []
  for (const pin of pins) {
    if (!SHA_PATTERN.test(pin.sha)) {
      throw new VerifierRefusalError(
        'verifier_sha_invalid',
        `${pin.source} verifierSha is not a 40-hex git tree hash or 64-hex SHA-256: ${pin.sha}`,
        { source: pin.source, sha: pin.sha }
      )
    }
    const computed = pin.sha.length === 40 ? actual.gitTreeSha : actual.directorySha
    if (computed !== pin.sha) {
      mismatches.push({ source: pin.source, expected: pin.sha, actual: computed })
    }
  }
  if (mismatches.length > 0) {
    const summary = mismatches
      .map((entry) => `${entry.source} pin ${entry.expected} != base ${entry.actual}`)
      .join('; ')
    throw new VerifierRefusalError(
      'verifier_sha_mismatch',
      `Refusing to score: verifier SHA mismatch (${summary})`,
      { mismatches, gitTreeSha: actual.gitTreeSha, directorySha: actual.directorySha }
    )
  }
}

function failingCheck(id, detail) {
  return [{ id, pass: false, detail }]
}

function readVerifierVerdict(resultsDir) {
  const verdictPath = path.join(resultsDir, 'verdict.json')
  if (!existsSync(verdictPath)) {
    return { raw: null, error: 'Verifier did not write verdict.json' }
  }
  try {
    return { raw: JSON.parse(readFileSync(verdictPath, 'utf8')), error: null }
  } catch (error) {
    return { raw: null, error: `verdict.json is not valid JSON: ${error.message}` }
  }
}

/**
 * Turn the verifier's raw output into the stamped verdict. Identity fields (task, refs, SHA,
 * duration) always come from the runner; pass requires a clean exit and every check passing.
 */
export function finalizeVerdict({ run, raw, readError, stamp, timeoutSeconds }) {
  const base = { ...stamp, recordedAt: new Date().toISOString() }
  if (run.timedOut) {
    return {
      status: 'timeout',
      verdict: {
        ...base,
        pass: false,
        checks: failingCheck(
          'verifier-timeout',
          `Verifier exceeded ${timeoutSeconds}s and its process group was terminated`
        )
      }
    }
  }
  if (!raw || typeof raw !== 'object') {
    const stderr = run.stderr.trim().slice(-STDERR_DETAIL_CHARS)
    return {
      status: 'verifier_error',
      verdict: {
        ...base,
        pass: false,
        checks: failingCheck(
          'verifier-output',
          `${readError} (exit ${run.code ?? run.signal})${stderr ? `: ${stderr}` : ''}`
        )
      }
    }
  }
  const checks = Array.isArray(raw.checks) ? raw.checks : []
  const candidate = {
    ...base,
    pass:
      raw.pass === true &&
      run.code === 0 &&
      checks.length > 0 &&
      checks.every((check) => check?.pass === true),
    checks,
    ...(raw.canaryDetected === undefined ? {} : { canaryDetected: raw.canaryDetected }),
    ...(raw.metrics === undefined ? {} : { metrics: raw.metrics })
  }
  const validateVerdict = validators().validateVerdict
  if (!validateVerdict(candidate)) {
    return {
      status: 'verifier_error',
      verdict: {
        ...base,
        pass: false,
        checks: failingCheck(
          'verdict-schema',
          `Verifier verdict fails verdict.schema.json: ${formatAjvErrors(validateVerdict.errors).join('; ')}`
        )
      }
    }
  }
  return { status: 'scored', verdict: candidate }
}

function materializeVerifier(repoRoot, commit, verifierRel, treeRoot) {
  const entries = listBaseFiles(repoRoot, commit, verifierRel)
  if (entries.length === 0) {
    throw new VerifierRefusalError(
      'verifier_missing',
      `Verifier directory is empty: ${verifierRel}`,
      {
        verifierDir: verifierRel
      }
    )
  }
  writeBaseFiles(repoRoot, entries, treeRoot)
  return entries
}

/**
 * Grade candidatePath with the immutable base-ref verifier of a task.
 * Throws VerifierRefusalError when it refuses to score; otherwise resolves with a verdict.
 */
export async function runEndStateVerifier(options) {
  const startedAt = Date.now()
  const candidate = resolveCandidate(options.candidatePath)
  const candidatePath = candidate.path
  if (candidate.kind === 'directory') {
    refuseGraderInsideCandidate(candidatePath)
  }
  const repoRoot = resolveRepoRoot(path.resolve(options.repoRoot ?? process.cwd()))
  const baseRef = options.baseRef ?? 'HEAD'
  const baseCommit = resolveBaseCommit(repoRoot, baseRef)
  const target = resolveGradingTarget(repoRoot, baseCommit, options, candidate)
  const { taskId, taskRel, verifierRel, entryRel, taskPin, timeoutSeconds } = target
  const gitTreeSha = runGit(repoRoot, ['rev-parse', `${baseCommit}:${verifierRel}`]).trim()
  const pins = [
    ...(options.expectedVerifierSha
      ? [{ source: 'expected', sha: options.expectedVerifierSha }]
      : []),
    ...(taskPin ? [{ source: 'task', sha: taskPin }] : [])
  ]
  const driver = resolveSandboxDriver(options.sandbox ?? 'auto', options.env ?? process.env)
  const timeoutMs = options.timeoutMs ?? timeoutSeconds * 1000
  const tempParent = options.tempDir ?? (driver.kind === 'guard' ? '/tmp' : os.tmpdir())
  const sandboxRoot = realpathSync(mkdtempSync(path.join(tempParent, 'kp-bench-verify-')))
  try {
    const treeRoot = path.join(sandboxRoot, 'tree')
    const verifierEntries = materializeVerifier(repoRoot, baseCommit, verifierRel, treeRoot)
    const directorySha = computeDirectoryChecksum(
      path.join(treeRoot, ...verifierRel.split('/'))
    ).treeSha256
    checkVerifierPins(pins, { gitTreeSha, directorySha })
    const supportModules = collectSupportModules(repoRoot, baseCommit, verifierEntries, treeRoot)
    const supportClosureSha = computeSupportClosureSha(treeRoot, supportModules)
    linkGradingNodeModules(GRADER_ROOT, treeRoot)
    makeTreeReadOnly(treeRoot)

    const resultsDir = path.join(sandboxRoot, 'results')
    const homeDir = path.join(sandboxRoot, 'home')
    const tmpDir = path.join(sandboxRoot, 'tmp')
    for (const dir of [resultsDir, homeDir, tmpDir]) {
      mkdirSync(dir, { recursive: true })
    }
    const dbPath = options.dbPath
      ? stageReadOnlyDatabase(options.dbPath, path.join(sandboxRoot, 'inputs'))
      : null
    if (dbPath) {
      makeTreeReadOnly(path.dirname(dbPath))
    }
    const gradedCandidate = stageCandidate(candidate, sandboxRoot)
    if (gradedCandidate !== candidatePath) {
      makeTreeReadOnly(path.dirname(gradedCandidate))
    }
    const candidateRef = options.candidateRef ?? describeCandidateRef(candidate)
    const env = buildVerifierEnv(options.env ?? process.env, { homeDir, tmpDir })
    const node = resolveNodeProgram()
    const verifierArgs = [
      path.join(treeRoot, ...entryRel.split('/')),
      '--candidate',
      gradedCandidate,
      '--results',
      resultsDir,
      '--base-ref',
      baseCommit,
      '--candidate-ref',
      candidateRef,
      ...(dbPath ? ['--db', dbPath] : [])
    ]
    const command =
      driver.kind === 'guard'
        ? wrapWithGuard(driver, {
            program: node,
            args: verifierArgs,
            cwd: sandboxRoot,
            readableRoots: [
              sandboxRoot,
              gradedCandidate,
              repoRoot,
              GRADER_ROOT,
              path.dirname(node)
            ],
            homeDir,
            envAllowlist: Object.keys(env)
          })
        : { program: node, args: verifierArgs }
    const run = await runIsolatedProcess({ ...command, cwd: sandboxRoot, env, timeoutMs })
    const { raw, error: readError } = run.timedOut
      ? { raw: null, error: null }
      : readVerifierVerdict(resultsDir)
    const verifierSha = options.expectedVerifierSha ?? taskPin ?? directorySha
    const { status, verdict } = finalizeVerdict({
      run,
      raw,
      readError,
      timeoutSeconds,
      stamp: {
        taskId,
        baseRef: baseCommit,
        candidateRef,
        verifierSha,
        durationMs: Date.now() - startedAt
      }
    })
    const verdictPath = options.resultsDir ? writeVerdict(options.resultsDir, verdict) : null
    return {
      status,
      verdict,
      verdictPath,
      taskId,
      taskDir: taskRel,
      baseRef,
      baseCommit,
      candidatePath,
      candidateKind: candidate.kind,
      verifierDir: verifierRel,
      verifierSha,
      verifierGitTreeSha: gitTreeSha,
      verifierDirectorySha: directorySha,
      supportModules,
      supportClosureSha,
      sandbox: driver.kind,
      exitCode: run.code,
      timedOut: run.timedOut
    }
  } finally {
    removeSandbox(sandboxRoot)
  }
}

function writeVerdict(resultsDir, verdict) {
  const target = path.resolve(resultsDir)
  mkdirSync(target, { recursive: true })
  const verdictPath = path.join(target, 'verdict.json')
  writeFileSync(verdictPath, `${JSON.stringify(verdict, null, 2)}\n`, 'utf8')
  return verdictPath
}

/**
 * The minimal reference a merge_ready payload carries for an end-state verdict.
 */
export function buildMergeReadyVerdictReference(result) {
  return {
    verdictPath: result.verdictPath,
    verifierSha: result.verdict.verifierSha,
    pass: result.verdict.pass,
    taskId: result.verdict.taskId,
    baseRef: result.verdict.baseRef
  }
}

const VALUE_FLAGS = new Set([
  'task-dir',
  'task-id',
  'tasks-dir',
  'verifier-dir',
  'candidate',
  'candidate-ref',
  'base',
  'db',
  'results',
  'expected-verifier-sha',
  'repo-root',
  'sandbox',
  'timeout-ms'
])

export function parseVerifyArgs(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const name = token.startsWith('--') ? token.slice(2) : null
    if (name === 'json') {
      flags.set('json', true)
    } else if (name && VALUE_FLAGS.has(name) && argv[index + 1] !== undefined) {
      flags.set(name, argv[index + 1])
      index += 1
    } else {
      throw new VerifierRefusalError(
        'invalid_argument',
        `Unknown or incomplete argument: ${token}`,
        {
          argument: token
        }
      )
    }
  }
  const timeoutMs = flags.has('timeout-ms') ? Number(flags.get('timeout-ms')) : undefined
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs <= 0)) {
    throw new VerifierRefusalError(
      'invalid_argument',
      '--timeout-ms must be a positive integer',
      {}
    )
  }
  return {
    json: flags.get('json') === true,
    options: {
      taskDir: flags.get('task-dir'),
      taskId: flags.get('task-id'),
      tasksDir: flags.get('tasks-dir'),
      verifierDir: flags.get('verifier-dir'),
      candidatePath: flags.get('candidate'),
      candidateRef: flags.get('candidate-ref'),
      baseRef: flags.get('base'),
      dbPath: flags.get('db'),
      resultsDir: flags.get('results'),
      expectedVerifierSha: flags.get('expected-verifier-sha'),
      repoRoot: flags.get('repo-root'),
      sandbox: flags.get('sandbox'),
      timeoutMs
    }
  }
}

function formatHumanResult(result) {
  const lines = [
    `${result.verdict.pass ? 'PASS' : 'FAIL'} ${result.taskId} (${result.status})`,
    `  base ${result.baseRef} @ ${result.baseCommit}`,
    `  verifier ${result.verifierDir} sha ${result.verifierSha}`,
    ...result.verdict.checks.map(
      (check) =>
        `  [${check.pass ? 'x' : ' '}] ${check.id}${check.detail ? `: ${check.detail.split('\n')[0]}` : ''}`
    )
  ]
  if (result.verdictPath) {
    lines.push(`  verdict ${result.verdictPath}`)
  }
  return lines.join('\n')
}

export async function main(
  argv = process.argv.slice(2),
  io = { stdout: process.stdout, stderr: process.stderr }
) {
  let json = argv.includes('--json')
  try {
    const parsed = parseVerifyArgs(argv)
    json = parsed.json
    const result = await runEndStateVerifier(parsed.options)
    const payload = { ok: true, result, mergeReady: buildMergeReadyVerdictReference(result) }
    io.stdout.write(
      json ? `${JSON.stringify(payload, null, 2)}\n` : `${formatHumanResult(result)}\n`
    )
    return result.verdict.pass ? VERIFY_EXIT_CODES.pass : VERIFY_EXIT_CODES.fail
  } catch (error) {
    if (!(error instanceof VerifierRefusalError)) {
      throw error
    }
    const refusal = { code: error.code, message: error.message, details: error.details }
    if (json) {
      io.stdout.write(`${JSON.stringify({ ok: false, refused: refusal }, null, 2)}\n`)
    } else {
      io.stderr.write(`Refused (${error.code}): ${error.message}\n`)
    }
    return VERIFY_EXIT_CODES.refused
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
