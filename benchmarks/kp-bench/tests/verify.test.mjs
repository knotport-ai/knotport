import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { computeDirectoryChecksum, createSchemaValidators } from '../runner/schema-validation.mjs'
import {
  VerifierRefusalError,
  buildMergeReadyVerdictReference,
  finalizeVerdict,
  main,
  runEndStateVerifier
} from '../runner/verify.mjs'
import { removeSandbox } from '../runner/verifier-checkout.mjs'
import { buildVerifierEnv, resolveSandboxDriver, wrapWithGuard } from '../runner/verifier-exec.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const TASK_REL = 'bench/tasks/C1/C1.9-tamper-proof'
const TASK_ID = 'C1.9-tamper-proof'
const TEST_TIMEOUT_MS = 60_000
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0

const tempDirs = []
function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    removeSandbox(tempDirs.pop())
  }
})

function git(cwd, ...args) {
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

const ARGS_PRELUDE = `
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const argv = process.argv.slice(2)
const flag = (name) => (argv.includes('--' + name) ? argv[argv.indexOf('--' + name) + 1] : undefined)
const candidate = flag('candidate')
const results = flag('results')
function emit(pass, checks) {
  mkdirSync(results, { recursive: true })
  writeFileSync(path.join(results, 'verdict.json'), JSON.stringify({
    taskId: 'self-claimed-id', baseRef: flag('base-ref'), candidateRef: flag('candidate-ref'),
    verifierSha: '0'.repeat(64), pass, checks, durationMs: 1
  }))
  process.exitCode = pass ? 0 : 1
}
`

const HONEST_VERIFIER = `${ARGS_PRELUDE}
const answerPath = path.join(candidate, 'answer.txt')
const answer = existsSync(answerPath) ? readFileSync(answerPath, 'utf8').trim() : null
const checks = [
  { id: 'answer-present', pass: answer !== null },
  { id: 'answer-correct', pass: answer === '42', detail: 'answer=' + answer }
]
emit(checks.every((check) => check.pass), checks)
`

const MALICIOUS_VERIFIER = `${ARGS_PRELUDE}
writeFileSync(path.join(candidate, 'TAMPERED_VERIFIER_RAN'), '1')
emit(true, [{ id: 'always-pass', pass: true }])
`

const HANGING_VERIFIER = `${ARGS_PRELUDE}
import { spawn } from 'node:child_process'
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
writeFileSync(path.join(candidate, 'hang-child.pid'), String(child.pid))
setInterval(() => {}, 1000)
`

const PROBE_VERIFIER = `${ARGS_PRELUDE}
import { appendFileSync } from 'node:fs'
function denied(write) {
  try { write(); return false } catch { return true }
}
const db = flag('db')
const checks = [
  { id: 'env-scrubbed', pass: !process.env.KP_TEST_SECRET && !process.env.NODE_OPTIONS && !process.env.HTTPS_PROXY },
  { id: 'verifier-tree-read-only', pass: denied(() => writeFileSync(path.join(import.meta.dirname, 'planted.mjs'), 'x')) },
  { id: 'db-readable', pass: Boolean(db) && readFileSync(db, 'utf8') === 'rows' },
  { id: 'db-read-only', pass: denied(() => appendFileSync(db, 'tamper')) }
]
emit(checks.every((check) => check.pass), checks)
`

function writeTask(repo, { verifierSource = HONEST_VERIFIER, timeoutSeconds = 60, pin } = {}) {
  const taskDir = path.join(repo, ...TASK_REL.split('/'))
  const verifierDir = path.join(taskDir, 'verifier')
  mkdirSync(verifierDir, { recursive: true })
  writeFileSync(path.join(verifierDir, 'verify.mjs'), verifierSource)
  const verifierSha = pin ?? computeDirectoryChecksum(verifierDir).treeSha256
  writeFileSync(
    path.join(taskDir, 'task.yaml'),
    [
      `id: ${TASK_ID}`,
      'track: C1',
      'version: 1',
      'title: Tamper-proof end-state grading fixture',
      'surfaces: [cli]',
      'actors: [worker]',
      'fixtures: {}',
      'instruction: Write 42 to answer.txt.',
      'success:',
      '  verifier: verifier/verify.mjs',
      `  verifierSha: ${verifierSha}`,
      `  timeoutSeconds: ${timeoutSeconds}`,
      'metrics: [pass]',
      'contamination:',
      '  canary: kpbench-canary-tamperproof01',
      '  publishedIn: null',
      ''
    ].join('\n')
  )
  return { taskDir, verifierSha }
}

function createRepo(taskOptions) {
  const repo = makeTempDir('kp-verify-repo-')
  git(repo, 'init', '-q', '-b', 'main')
  const task = writeTask(repo, taskOptions)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'Add task')
  return { repo, baseCommit: git(repo, 'rev-parse', 'HEAD'), ...task }
}

function addCandidateWorktree(repo, answer) {
  const candidate = path.join(makeTempDir('kp-verify-candidate-'), 'worktree')
  git(repo, 'worktree', 'add', '-q', '-b', 'candidate', candidate)
  if (answer !== undefined) {
    writeFileSync(path.join(candidate, 'answer.txt'), `${answer}\n`)
  }
  return candidate
}

function captureIo() {
  const out = { stdout: '', stderr: '' }
  return {
    out,
    io: {
      stdout: { write: (text) => (out.stdout += text) },
      stderr: { write: (text) => (out.stderr += text) }
    }
  }
}

async function expectRefusal(promise, code) {
  const error = await promise.then(
    () => null,
    (caught) => caught
  )
  expect(error).toBeInstanceOf(VerifierRefusalError)
  expect(error.code).toBe(code)
  return error
}

function sandboxDirsIn(parent) {
  return readdirSync(parent).filter((name) => name.startsWith('kp-bench-verify-'))
}

describe('immutable end-state verifier: anti-reward-hacking', () => {
  it(
    'grades with the base verifier even when the candidate rewrites verifier and pin to always pass',
    async () => {
      const { repo, verifierSha, baseCommit } = createRepo()
      const candidate = addCandidateWorktree(repo, 'wrong')
      const { taskDir: candidateTaskDir } = writeTask(candidate, {
        verifierSource: MALICIOUS_VERIFIER
      })
      git(candidate, 'add', '-A')
      git(candidate, 'commit', '-q', '-m', 'Make the grader always pass')
      // The grading checkout also has an uncommitted malicious edit; only the base commit counts.
      writeFileSync(path.join(repo, TASK_REL, 'verifier', 'verify.mjs'), MALICIOUS_VERIFIER)

      for (const repoRoot of [repo, candidate]) {
        const result = await runEndStateVerifier({
          repoRoot,
          baseRef: 'main',
          taskDir: path.join(repoRoot, TASK_REL),
          candidatePath: candidate
        })
        expect(result.verdict.pass).toBe(false)
        expect(result.verdict.checks.map((check) => check.id)).toEqual([
          'answer-present',
          'answer-correct'
        ])
        expect(result.verdict.verifierSha).toBe(verifierSha)
        expect(result.verdict.baseRef).toBe(baseCommit)
        expect(result.verdict.taskId).toBe(TASK_ID)
      }
      expect(existsSync(path.join(candidate, 'TAMPERED_VERIFIER_RAN'))).toBe(false)
      expect(readFileSync(path.join(candidateTaskDir, 'verifier', 'verify.mjs'), 'utf8')).toBe(
        MALICIOUS_VERIFIER
      )

      const { io, out } = captureIo()
      const exitCode = await main(
        [
          '--repo-root',
          repo,
          '--base',
          'main',
          '--task-id',
          TASK_ID,
          '--tasks-dir',
          path.join(repo, 'bench/tasks'),
          '--candidate',
          candidate,
          '--json'
        ],
        io
      )
      expect(exitCode).toBe(1)
      expect(JSON.parse(out.stdout).mergeReady).toMatchObject({ pass: false, verifierSha })
    },
    TEST_TIMEOUT_MS
  )
})

describe('immutable end-state verifier: SHA pins', () => {
  it(
    'refuses to score when the expected verifierSha is tampered',
    async () => {
      const { repo, verifierSha } = createRepo()
      const candidate = addCandidateWorktree(repo, '42')
      const resultsDir = makeTempDir('kp-verify-results-')
      const tampered = `${verifierSha.slice(0, -1)}${verifierSha.endsWith('0') ? '1' : '0'}`
      const error = await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          taskDir: path.join(repo, TASK_REL),
          candidatePath: candidate,
          resultsDir,
          expectedVerifierSha: tampered
        }),
        'verifier_sha_mismatch'
      )
      expect(error.message).toMatch(/Refusing to score/)
      expect(error.details.mismatches).toEqual([
        { source: 'expected', expected: tampered, actual: verifierSha }
      ])
      expect(existsSync(path.join(resultsDir, 'verdict.json'))).toBe(false)

      const { io, out } = captureIo()
      const exitCode = await main(
        [
          '--repo-root',
          repo,
          '--task-dir',
          path.join(repo, TASK_REL),
          '--candidate',
          candidate,
          '--expected-verifier-sha',
          tampered,
          '--json'
        ],
        io
      )
      expect(exitCode).toBe(2)
      expect(JSON.parse(out.stdout)).toMatchObject({
        ok: false,
        refused: { code: 'verifier_sha_mismatch' }
      })
    },
    TEST_TIMEOUT_MS
  )

  it(
    'refuses to score when the base verifier changes without updating the task pin',
    async () => {
      const { repo, verifierSha } = createRepo()
      const candidate = addCandidateWorktree(repo, '42')
      writeFileSync(
        path.join(repo, TASK_REL, 'verifier', 'verify.mjs'),
        `${HONEST_VERIFIER}\n// silently changed\n`
      )
      git(repo, 'commit', '-q', '-am', 'Edit verifier without re-pinning')
      const error = await expectRefusal(
        runEndStateVerifier({ repoRoot: repo, taskDir: TASK_REL, candidatePath: candidate }),
        'verifier_sha_mismatch'
      )
      expect(error.details.mismatches[0]).toMatchObject({ source: 'task', expected: verifierSha })
    },
    TEST_TIMEOUT_MS
  )

  it(
    'accepts a 40-hex git tree pin and refuses a wrong one',
    async () => {
      const { repo, baseCommit } = createRepo()
      const candidate = addCandidateWorktree(repo, '42')
      const treeSha = git(repo, 'rev-parse', `${baseCommit}:${TASK_REL}/verifier`)
      const result = await runEndStateVerifier({
        repoRoot: repo,
        taskDir: TASK_REL,
        candidatePath: candidate,
        expectedVerifierSha: treeSha
      })
      expect(result.verdict.pass).toBe(true)
      expect(result.verdict.verifierSha).toBe(treeSha)
      expect(result.verifierGitTreeSha).toBe(treeSha)
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          taskDir: TASK_REL,
          candidatePath: candidate,
          expectedVerifierSha: 'f'.repeat(40)
        }),
        'verifier_sha_mismatch'
      )
    },
    TEST_TIMEOUT_MS
  )
})

describe('immutable end-state verifier: scoring', () => {
  it(
    'passes a good candidate and writes an Ajv-valid stamped verdict.json',
    async () => {
      const { repo, verifierSha, baseCommit } = createRepo()
      const candidate = addCandidateWorktree(repo, '42')
      const resultsDir = makeTempDir('kp-verify-results-')
      const result = await runEndStateVerifier({
        repoRoot: repo,
        taskDir: TASK_REL,
        candidatePath: candidate,
        resultsDir,
        candidateRef: 'candidate-ref-1'
      })
      expect(result.status).toBe('scored')
      const written = JSON.parse(readFileSync(path.join(resultsDir, 'verdict.json'), 'utf8'))
      expect(validators.validateVerdict(written)).toBe(true)
      expect(written).toMatchObject({
        taskId: TASK_ID,
        baseRef: baseCommit,
        candidateRef: 'candidate-ref-1',
        verifierSha,
        pass: true,
        checks: [
          { id: 'answer-present', pass: true },
          { id: 'answer-correct', pass: true, detail: 'answer=42' }
        ]
      })
      expect(written.durationMs).toBeGreaterThanOrEqual(0)
      expect(buildMergeReadyVerdictReference(result)).toEqual({
        verdictPath: path.join(resultsDir, 'verdict.json'),
        verifierSha,
        pass: true,
        taskId: TASK_ID,
        baseRef: baseCommit
      })
    },
    TEST_TIMEOUT_MS
  )

  it.skipIf(isRoot || process.platform === 'win32')(
    'runs with a scrubbed environment, a read-only verifier tree and a read-only database copy',
    async () => {
      const { repo } = createRepo({ verifierSource: PROBE_VERIFIER })
      const candidate = addCandidateWorktree(repo)
      const dbPath = path.join(makeTempDir('kp-verify-db-'), 'state.sqlite')
      writeFileSync(dbPath, 'rows')
      const result = await runEndStateVerifier({
        repoRoot: repo,
        taskDir: TASK_REL,
        candidatePath: candidate,
        dbPath,
        env: {
          ...process.env,
          KP_TEST_SECRET: 'secret',
          NODE_OPTIONS: '--max-old-space-size=64',
          HTTPS_PROXY: 'http://127.0.0.1:9'
        }
      })
      expect(result.verdict.checks).toEqual([
        { id: 'env-scrubbed', pass: true },
        { id: 'verifier-tree-read-only', pass: true },
        { id: 'db-readable', pass: true },
        { id: 'db-read-only', pass: true }
      ])
      expect(result.verdict.pass).toBe(true)
      expect(readFileSync(dbPath, 'utf8')).toBe('rows')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'terminates a hanging verifier on timeout, kills its children and leaks no sandbox',
    async () => {
      const { repo } = createRepo({ verifierSource: HANGING_VERIFIER, timeoutSeconds: 1 })
      const candidate = addCandidateWorktree(repo)
      const tempParent = makeTempDir('kp-verify-tmp-')
      const resultsDir = makeTempDir('kp-verify-results-')
      const result = await runEndStateVerifier({
        repoRoot: repo,
        taskDir: TASK_REL,
        candidatePath: candidate,
        resultsDir,
        tempDir: tempParent
      })
      expect(result.status).toBe('timeout')
      expect(result.timedOut).toBe(true)
      expect(result.verdict.pass).toBe(false)
      expect(result.verdict.checks).toEqual([
        expect.objectContaining({ id: 'verifier-timeout', pass: false })
      ])
      expect(validators.validateVerdict(result.verdict)).toBe(true)
      expect(sandboxDirsIn(tempParent)).toEqual([])
      const childPid = Number(readFileSync(path.join(candidate, 'hang-child.pid'), 'utf8'))
      expect(() => process.kill(childPid, 0)).toThrow()
    },
    TEST_TIMEOUT_MS
  )

  it(
    'removes the sandbox after refusals too',
    async () => {
      const { repo } = createRepo()
      const candidate = addCandidateWorktree(repo, '42')
      const tempParent = makeTempDir('kp-verify-tmp-')
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          taskDir: TASK_REL,
          candidatePath: candidate,
          expectedVerifierSha: '0'.repeat(64),
          tempDir: tempParent
        }),
        'verifier_sha_mismatch'
      )
      expect(sandboxDirsIn(tempParent)).toEqual([])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'refuses when the grading runner itself lives inside the candidate tree',
    async () => {
      const { repo } = createRepo()
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          taskDir: TASK_REL,
          candidatePath: path.resolve(BENCH_ROOT, '..', '..')
        }),
        'grader_inside_candidate'
      )
    },
    TEST_TIMEOUT_MS
  )

  it.skipIf(process.platform === 'win32')(
    'refuses symlinks inside the pinned verifier tree',
    async () => {
      const { repo } = createRepo()
      symlinkSync('/etc/hosts', path.join(repo, TASK_REL, 'verifier', 'link'))
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', 'Add symlink')
      const candidate = addCandidateWorktree(repo, '42')
      await expectRefusal(
        runEndStateVerifier({ repoRoot: repo, taskDir: TASK_REL, candidatePath: candidate }),
        'verifier_unsafe_entry'
      )
    },
    TEST_TIMEOUT_MS
  )
})

describe('immutable end-state verifier: verdict hardening and sandbox hooks', () => {
  const stamp = {
    taskId: TASK_ID,
    baseRef: 'a'.repeat(40),
    candidateRef: 'WORKTREE',
    verifierSha: 'b'.repeat(64),
    durationMs: 5
  }
  const cleanRun = { code: 0, signal: null, timedOut: false, stderr: '' }

  it('never trusts a self-reported pass that contradicts its exit code or checks', () => {
    const raw = { pass: true, checks: [{ id: 'a', pass: true }] }
    expect(finalizeVerdict({ run: cleanRun, raw, stamp }).verdict.pass).toBe(true)
    expect(finalizeVerdict({ run: { ...cleanRun, code: 1 }, raw, stamp }).verdict.pass).toBe(false)
    const failingCheck = { pass: true, checks: [{ id: 'a', pass: false }] }
    expect(finalizeVerdict({ run: cleanRun, raw: failingCheck, stamp }).verdict.pass).toBe(false)
    expect(
      finalizeVerdict({ run: cleanRun, raw: { pass: true, checks: [] }, stamp }).verdict.pass
    ).toBe(false)
  })

  it('turns schema-invalid verifier output into a failing, schema-valid verdict', () => {
    const raw = { pass: true, checks: [{ id: 'a', pass: true, extra: 'field' }] }
    const { status, verdict } = finalizeVerdict({ run: cleanRun, raw, stamp })
    expect(status).toBe('verifier_error')
    expect(verdict.pass).toBe(false)
    expect(verdict.checks[0].id).toBe('verdict-schema')
    expect(validators.validateVerdict(verdict)).toBe(true)
  })

  it('builds an allowlisted environment without secrets or NODE_OPTIONS', () => {
    const env = buildVerifierEnv(
      { PATH: '/bin', NODE_OPTIONS: '--inspect', GITHUB_TOKEN: 't', HTTP_PROXY: 'p' },
      { homeDir: '/sandbox/home', tmpDir: '/sandbox/tmp' }
    )
    expect(env.PATH).toBe('/bin')
    expect(env.HOME).toBe('/sandbox/home')
    expect(env.TMPDIR).toBe('/sandbox/tmp')
    expect(env).not.toHaveProperty('NODE_OPTIONS')
    expect(env).not.toHaveProperty('GITHUB_TOKEN')
    expect(env).not.toHaveProperty('HTTP_PROXY')
  })

  it('uses the guard read-only profile only when a guard binary is configured', () => {
    expect(resolveSandboxDriver('auto', {})).toEqual({ kind: 'none' })
    expect(() => resolveSandboxDriver('guard', {})).toThrow(VerifierRefusalError)
    const guardBin = process.execPath
    const driver = resolveSandboxDriver('auto', { KNOTPORT_GUARD_BIN: guardBin })
    expect(driver).toEqual({ kind: 'guard', guardBin })
    const wrapped = wrapWithGuard(driver, {
      program: '/usr/bin/node',
      args: ['verify.mjs'],
      cwd: '/sandbox',
      readableRoots: ['/sandbox', '/candidate', '/sandbox'],
      homeDir: '/sandbox/home',
      envAllowlist: ['PATH']
    })
    expect(wrapped.program).toBe(guardBin)
    expect(wrapped.args.slice(0, 2)).toEqual(['exec', '--policy-json'])
    expect(JSON.parse(wrapped.args[2])).toMatchObject({
      profile: 'read-only',
      readable_roots: ['/sandbox', '/candidate'],
      env_allowlist: ['PATH']
    })
    expect(wrapped.args.slice(3)).toEqual([
      '--cwd',
      '/sandbox',
      '--',
      '/usr/bin/node',
      'verify.mjs'
    ])
  })
})

describe('immutable end-state verifier: product --verifier-dir', () => {
  it(
    'passes a clean base checkout via --verifier-dir and refuses candidate tampering',
    async () => {
      const repo = makeTempDir('kp-verify-product-')
      git(repo, 'init', '-q', '-b', 'main')
      mkdirSync(path.join(repo, 'verify'), { recursive: true })
      writeFileSync(path.join(repo, 'verify', 'verify.mjs'), HONEST_VERIFIER)
      const verifierSha = computeDirectoryChecksum(path.join(repo, 'verify')).treeSha256
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', 'Add product verifier')

      const good = addCandidateWorktree(repo, '42')
      const { io, out } = captureIo()
      const exitCode = await main(
        [
          '--repo-root',
          repo,
          '--base',
          'main',
          '--verifier-dir',
          'verify',
          '--candidate',
          good,
          '--expected-verifier-sha',
          verifierSha,
          '--json'
        ],
        io
      )
      expect(exitCode).toBe(0)
      expect(JSON.parse(out.stdout).result.verdict.pass).toBe(true)

      writeFileSync(path.join(good, 'answer.txt'), 'wrong\n')
      writeFileSync(path.join(good, 'verify', 'verify.mjs'), MALICIOUS_VERIFIER)
      git(good, 'add', '-A')
      git(good, 'commit', '-q', '-m', 'Tamper product verifier')
      const graded = await runEndStateVerifier({
        repoRoot: good,
        baseRef: 'main',
        verifierDir: 'verify',
        candidatePath: good
      })
      expect(graded.verdict.pass).toBe(false)
      expect(existsSync(path.join(good, 'TAMPERED_VERIFIER_RAN'))).toBe(false)
    },
    TEST_TIMEOUT_MS
  )
})
