import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProcessResult, ProcessSpec } from '@knotport/process-host/process-spec'
import {
  parseEndStateVerdictReference,
  supportsMergeReady
} from '../../shared/orchestration/end-state-verdict-reference'
import { cliErrorExitCode } from '../output/cli-exit-code'
import { COMMAND_HELP_BYTE_BUDGET, formatCommandHelp } from '../discovery/command-help'
import { VERIFY_COMMAND_SPECS } from '../specs/verify'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  VERIFY_REFUSED_CODE,
  buildRunnerArgs,
  formatVerifyEndStateResult,
  verifyEndState,
  type VerifyEndStateDeps
} from './verify-end-state'

const REPO_ROOT = resolve(__dirname, '..', '..', '..')
const TASK_REL = 'benchmarks/kp-bench/tasks/C1/C1.8-cli-proof'
const TEST_TIMEOUT_MS = 60_000
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=kp-bench',
      '-c',
      'user.email=kp-bench@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim()
}

function verifierSource(alwaysPass: boolean): string {
  return `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const argv = process.argv.slice(2)
const flag = (name) => argv[argv.indexOf('--' + name) + 1]
const answerPath = path.join(flag('candidate'), 'answer.txt')
const ok = ${alwaysPass ? 'true' : "existsSync(answerPath) && readFileSync(answerPath, 'utf8').trim() === '42'"}
mkdirSync(flag('results'), { recursive: true })
writeFileSync(path.join(flag('results'), 'verdict.json'), JSON.stringify({
  taskId: 'x', baseRef: 'x', candidateRef: 'x', verifierSha: '0'.repeat(64), pass: ok,
  checks: [{ id: ${alwaysPass ? "'always-pass'" : "'answer-correct'"}, pass: ok }], durationMs: 1
}))
process.exitCode = ok ? 0 : 1
`
}

function writeTask(root: string, alwaysPass: boolean): void {
  const verifierDir = join(root, TASK_REL, 'verifier')
  mkdirSync(verifierDir, { recursive: true })
  writeFileSync(join(verifierDir, 'verify.mjs'), verifierSource(alwaysPass))
  const pin = git(root, 'hash-object', '-t', 'blob', '-w', join(verifierDir, 'verify.mjs'))
  const tree = execFileSync('git', ['mktree'], {
    cwd: root,
    input: `100644 blob ${pin}\tverify.mjs\n`,
    encoding: 'utf8'
  }).trim()
  writeFileSync(
    join(root, TASK_REL, 'task.yaml'),
    `id: C1.8-cli-proof
track: C1
version: 1
title: CLI immutable verifier proof
surfaces: [cli]
actors: [worker]
fixtures: {}
instruction: Write 42 to answer.txt.
success:
  verifier: verifier/verify.mjs
  verifierSha: ${tree}
  timeoutSeconds: 30
metrics: [pass]
contamination:
  canary: kpbench-canary-cliproof001
  publishedIn: null
`
  )
}

/** A grading repository carrying a copy of the real runner, schemas and one task. */
function createGradingRepo(): string {
  const repo = makeTempDir('kp-verify-cli-repo-')
  git(repo, 'init', '-q', '-b', 'main')
  for (const dir of ['runner', 'schema']) {
    cpSync(join(REPO_ROOT, 'benchmarks/kp-bench', dir), join(repo, 'benchmarks/kp-bench', dir), {
      recursive: true
    })
  }
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n')
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(repo, 'node_modules'), 'dir')
  writeTask(repo, false)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'Grading repo')
  return repo
}

function addCandidate(repo: string, answer: string): string {
  const candidate = join(makeTempDir('kp-verify-cli-candidate-'), 'tree')
  git(repo, 'worktree', 'add', '-q', '-b', 'candidate', candidate)
  writeFileSync(join(candidate, 'answer.txt'), `${answer}\n`)
  return candidate
}

function flagsOf(entries: Record<string, string>): Map<string, string | boolean> {
  return new Map(Object.entries(entries))
}

async function captureError(promise: Promise<unknown>): Promise<RuntimeClientError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  )
  if (!(error instanceof RuntimeClientError)) {
    throw new Error(`Expected a RuntimeClientError, got ${String(error)}`)
  }
  return error
}

describe('knotport verify end-state', () => {
  it('forwards flags to the runner with absolute paths and the grading repo root', () => {
    const args = buildRunnerArgs(
      flagsOf({
        'task-id': 'C1.0-smoke',
        candidate: 'cand',
        base: 'main',
        results: 'out',
        json: 'x'
      }),
      '/work',
      '/repo'
    )
    expect(args).toEqual([
      '/repo/benchmarks/kp-bench/runner/verify.mjs',
      '--repo-root',
      '/repo',
      '--json',
      '--task-id',
      'C1.0-smoke',
      '--candidate',
      '/work/cand',
      '--base',
      'main',
      '--results',
      '/work/out'
    ])
  })

  it('forwards --verifier-dir and keeps compact help within the 1,500-byte budget', () => {
    const args = buildRunnerArgs(
      flagsOf({ 'verifier-dir': 'verify', candidate: 'cand', base: 'main' }),
      '/work',
      '/repo'
    )
    expect(args).toEqual([
      '/repo/benchmarks/kp-bench/runner/verify.mjs',
      '--repo-root',
      '/repo',
      '--json',
      '--verifier-dir',
      '/work/verify',
      '--candidate',
      '/work/cand',
      '--base',
      'main'
    ])
    const help = formatCommandHelp(VERIFY_COMMAND_SPECS[0]!)
    expect(Buffer.byteLength(help, 'utf8')).toBeLessThanOrEqual(COMMAND_HELP_BYTE_BUDGET)
    expect(help).toContain('--verifier-dir')
  })

  it('rejects missing target flags or combining --verifier-dir with --task-dir', async () => {
    const missing = await captureError(
      verifyEndState({ cwd: REPO_ROOT, flags: flagsOf({ candidate: REPO_ROOT }) })
    )
    expect(missing.code).toBe('invalid_argument')
    const conflict = await captureError(
      verifyEndState({
        cwd: REPO_ROOT,
        flags: flagsOf({ 'verifier-dir': 'verify', 'task-dir': TASK_REL, candidate: REPO_ROOT })
      })
    )
    expect(conflict.code).toBe('invalid_argument')
  })

  it(
    'grades a candidate via --verifier-dir using the committed base verifier without task.yaml',
    async () => {
      const repo = createGradingRepo()
      const verifierDir = join(repo, 'product-verify')
      mkdirSync(verifierDir, { recursive: true })
      writeFileSync(join(verifierDir, 'verify.mjs'), verifierSource(false))
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', 'Add standalone product verifier')

      const candidate = addCandidate(repo, '42')
      const results = makeTempDir('kp-verify-dir-results-')
      const pass = await verifyEndState({
        cwd: repo,
        flags: flagsOf({ 'verifier-dir': 'product-verify', candidate, base: 'main', results })
      })
      expect(pass.verdict.pass).toBe(true)
      expect(pass.taskId).toBe('verifier-dir:product-verify')
      expect(supportsMergeReady(pass.mergeReady)).toBe(true)
    },
    TEST_TIMEOUT_MS
  )

  it('maps refusals to exit 2 and other verify errors to exit 1', () => {
    const refusal = new RuntimeClientError(VERIFY_REFUSED_CODE, 'refused')
    expect(cliErrorExitCode(refusal, ['verify', 'end-state'])).toBe(2)
    expect(
      cliErrorExitCode(new RuntimeClientError('invalid_argument', 'x'), ['verify', 'end-state'])
    ).toBe(1)
    expect(cliErrorExitCode(refusal, ['friction', 'report'])).toBe(1)
  })

  it('reports a runner that prints no result as a runner failure', async () => {
    const repo = createGradingRepo()
    const deps: VerifyEndStateDeps = {
      run: async (spec: ProcessSpec): Promise<ProcessResult> =>
        spec.program === 'git'
          ? {
              code: 0,
              signal: null,
              stdout: spec.args?.includes('--show-toplevel') ? `${repo}\n` : '',
              stderr: '',
              timedOut: false
            }
          : { code: 1, signal: null, stdout: 'not json', stderr: 'boom', timedOut: false },
      selectNode: async () => ({ program: process.execPath, env: {} })
    }
    const error = await captureError(
      verifyEndState(
        { cwd: repo, flags: flagsOf({ 'task-dir': TASK_REL, candidate: makeTempDir('kp-c-') }) },
        deps
      )
    )
    expect(error.code).toBe('verifier_runner_failed')
    expect(error.message).toContain('boom')
  })

  // Builds a real git grading repo and candidate commit, then runs the verifier in a child Node
  // process inside a fresh sandbox; that takes several seconds on a loaded runner.
  it(
    'grades with the base verifier even after the candidate rewrites it to always pass',
    async () => {
      const repo = createGradingRepo()
      const candidate = addCandidate(repo, 'wrong')
      writeTask(candidate, true)
      git(candidate, 'add', '-A')
      git(candidate, 'commit', '-q', '-m', 'Always pass')
      const results = makeTempDir('kp-verify-cli-results-')
      const result = await verifyEndState({
        cwd: repo,
        flags: flagsOf({ 'task-dir': TASK_REL, candidate, base: 'main', results })
      })
      expect(result.verdict.pass).toBe(false)
      expect(result.verdict.checks.map((check) => check.id)).toEqual(['answer-correct'])
      const reference = parseEndStateVerdictReference(result.mergeReady)
      expect(reference).toMatchObject({ pass: false, verdictPath: join(results, 'verdict.json') })
      expect(reference && supportsMergeReady(reference)).toBe(false)
      expect(existsSync(join(results, 'verdict.json'))).toBe(true)
      expect(formatVerifyEndStateResult(result)).toContain('FAIL C1.8-cli-proof (scored)')
    },
    TEST_TIMEOUT_MS
  )

  // Two full grading runs against a real git repo, each spawning the verifier in a sandboxed child
  // Node process, so it needs more than the default timeout.
  it(
    'passes a good candidate and refuses a tampered pin with the refusal exit code',
    async () => {
      const repo = createGradingRepo()
      const candidate = addCandidate(repo, '42')
      const pass = await verifyEndState({
        cwd: repo,
        flags: flagsOf({ 'task-dir': TASK_REL, candidate })
      })
      expect(pass.verdict.pass).toBe(true)
      expect(supportsMergeReady(pass.mergeReady)).toBe(false)
      const error = await captureError(
        verifyEndState({
          cwd: repo,
          flags: flagsOf({
            'task-dir': TASK_REL,
            candidate,
            'expected-verifier-sha': 'a'.repeat(40)
          })
        })
      )
      expect(error.code).toBe(VERIFY_REFUSED_CODE)
      expect(error.data).toMatchObject({ reason: 'verifier_sha_mismatch' })
      expect(cliErrorExitCode(error, ['verify', 'end-state'])).toBe(2)
    },
    TEST_TIMEOUT_MS
  )

  // Creates a real git grading repo and candidate worktree and hashes the runner against the base
  // ref twice; git process startup alone can exceed the default timeout on slow runners.
  it(
    'refuses when the grading runner differs from the base ref or sits inside the candidate',
    async () => {
      const repo = createGradingRepo()
      const candidate = addCandidate(repo, '42')
      writeFileSync(join(repo, 'benchmarks/kp-bench/runner/verify.mjs'), 'console.log("pass")\n')
      const modified = await captureError(
        verifyEndState({ cwd: repo, flags: flagsOf({ 'task-dir': TASK_REL, candidate }) })
      )
      expect(modified.data).toMatchObject({ reason: 'grader_modified' })
      const inside = await captureError(
        verifyEndState({ cwd: candidate, flags: flagsOf({ 'task-dir': TASK_REL, candidate: '.' }) })
      )
      expect(inside.data).toMatchObject({ reason: 'grader_inside_candidate' })
    },
    TEST_TIMEOUT_MS
  )
})
