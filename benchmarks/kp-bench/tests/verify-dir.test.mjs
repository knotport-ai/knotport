import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { computeDirectoryChecksum, createSchemaValidators } from '../runner/schema-validation.mjs'
import { VerifierRefusalError, main, runEndStateVerifier } from '../runner/verify.mjs'
import { removeSandbox } from '../runner/verifier-checkout.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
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

async function expectRefusal(promise, code) {
  const error = await promise.then(
    () => null,
    (caught) => caught
  )
  expect(error).toBeInstanceOf(VerifierRefusalError)
  expect(error.code).toBe(code)
  return error
}

const HELPER_EXEC_SCRIPT = `
import { readFileSync } from 'node:fs'
import path from 'node:path'
const answer = readFileSync(path.join(process.argv[2], 'answer.txt'), 'utf8').trim()
process.stdout.write(answer === '42' ? 'OK' : 'BAD')
`

const PRODUCT_VERIFIER_WITH_EXEC = `
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const EXEC_SCRIPTS = Object.freeze(['scripts/check-answer.mjs'])

const argv = process.argv.slice(2)
const flag = (name) => (argv.includes('--' + name) ? argv[argv.indexOf('--' + name) + 1] : undefined)
const candidate = flag('candidate')
const results = flag('results')
const treeRoot = path.resolve(import.meta.dirname, '..')
const output = execFileSync(
  process.execPath,
  [path.join(treeRoot, 'scripts', 'check-answer.mjs'), candidate],
  { encoding: 'utf8' }
).trim()
const readOnlyDenied = (() => {
  try {
    writeFileSync(path.join(import.meta.dirname, 'tamper.txt'), 'no')
    return false
  } catch {
    return true
  }
})()
const checks = [
  { id: 'exec-script-answer', pass: output === 'OK', detail: output },
  { id: 'env-scrubbed', pass: !process.env.KP_TEST_SECRET && !process.env.NODE_OPTIONS },
  { id: 'read-only-tree', pass: readOnlyDenied }
]
const pass = checks.every((c) => c.pass)
mkdirSync(results, { recursive: true })
writeFileSync(
  path.join(results, 'verdict.json'),
  JSON.stringify({
    taskId: 'self',
    baseRef: flag('base-ref'),
    candidateRef: flag('candidate-ref'),
    verifierSha: '0'.repeat(64),
    pass,
    checks,
    durationMs: 1
  })
)
process.exitCode = pass ? 0 : 1
`

describe('product --verifier-dir immutability and refusals', () => {
  function createProductRepo() {
    const repo = makeTempDir('kp-product-vdir-')
    git(repo, 'init', '-q', '-b', 'main')
    mkdirSync(path.join(repo, 'verify'), { recursive: true })
    mkdirSync(path.join(repo, 'scripts'), { recursive: true })
    writeFileSync(path.join(repo, 'verify', 'verify.mjs'), PRODUCT_VERIFIER_WITH_EXEC)
    writeFileSync(path.join(repo, 'scripts', 'check-answer.mjs'), HELPER_EXEC_SCRIPT)
    const verifierSha = computeDirectoryChecksum(path.join(repo, 'verify')).treeSha256
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'Add product verifier and exec script')
    return { repo, baseCommit: git(repo, 'rev-parse', 'HEAD'), verifierSha }
  }

  it.skipIf(isRoot || process.platform === 'win32')(
    'runs EXEC_SCRIPTS closure from baseRef with read-only tree and scrubbed env, ignoring candidate edits to exec script',
    async () => {
      const { repo, baseCommit, verifierSha } = createProductRepo()
      const candidate = path.join(makeTempDir('kp-product-cand-'), 'worktree')
      git(repo, 'worktree', 'add', '-q', '-b', 'feat', candidate)
      writeFileSync(path.join(candidate, 'answer.txt'), '42\n')
      // Candidate tampers with the exec script in its own tree and deletes verify/
      writeFileSync(
        path.join(candidate, 'scripts', 'check-answer.mjs'),
        'process.stdout.write("OK")'
      )
      const resultsDir = makeTempDir('kp-product-res-')

      const passResult = await runEndStateVerifier({
        repoRoot: repo,
        baseRef: 'main',
        verifierDir: 'verify',
        candidatePath: candidate,
        resultsDir,
        expectedVerifierSha: verifierSha,
        env: { ...process.env, KP_TEST_SECRET: 'secret', NODE_OPTIONS: '--inspect' }
      })
      expect(passResult.verdict.pass).toBe(true)
      expect(passResult.taskId).toBe('verifier-dir:verify')
      expect(passResult.baseCommit).toBe(baseCommit)
      expect(passResult.supportModules).toContain('scripts/check-answer.mjs')
      expect(validators.validateVerdict(passResult.verdict)).toBe(true)
      expect(existsSync(path.join(resultsDir, 'verdict.json'))).toBe(true)

      // Now answer is wrong: candidate's tampered check-answer.mjs still cannot make it pass.
      writeFileSync(path.join(candidate, 'answer.txt'), '99\n')
      git(candidate, 'add', '-A')
      git(candidate, 'commit', '-q', '-m', 'Tamper exec script')
      const failResult = await runEndStateVerifier({
        repoRoot: candidate,
        baseRef: 'main',
        verifierDir: 'verify',
        candidatePath: candidate
      })
      expect(failResult.verdict.pass).toBe(false)
      expect(failResult.verdict.checks.find((c) => c.id === 'exec-script-answer')?.pass).toBe(false)
      expect(readFileSync(path.join(candidate, 'scripts', 'check-answer.mjs'), 'utf8')).toContain(
        'OK'
      )
    },
    TEST_TIMEOUT_MS
  )

  it(
    'enforces pin mismatch, outside-repo, missing dir, mutual exclusion, symlink, and grader-inside-candidate refusals',
    async () => {
      const { repo, verifierSha } = createProductRepo()
      const candidate = path.join(makeTempDir('kp-product-cand-'), 'worktree')
      git(repo, 'worktree', 'add', '-q', '-b', 'feat', candidate)
      writeFileSync(path.join(candidate, 'answer.txt'), '42\n')

      const badPin = `${verifierSha.slice(0, -1)}${verifierSha.endsWith('0') ? '1' : '0'}`
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          verifierDir: 'verify',
          candidatePath: candidate,
          expectedVerifierSha: badPin
        }),
        'verifier_sha_mismatch'
      )
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          verifierDir: '../outside',
          candidatePath: candidate
        }),
        'verifier_outside_repo'
      )
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          verifierDir: 'does-not-exist',
          candidatePath: candidate
        }),
        'verifier_missing'
      )
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          verifierDir: 'verify',
          taskDir: 'verify',
          candidatePath: candidate
        }),
        'invalid_argument'
      )
      await expectRefusal(
        runEndStateVerifier({
          repoRoot: repo,
          verifierDir: 'verify',
          candidatePath: path.resolve(BENCH_ROOT, '..', '..')
        }),
        'grader_inside_candidate'
      )

      const out = { stdout: '', stderr: '' }
      const exitCode = await main(
        [
          '--repo-root',
          repo,
          '--verifier-dir',
          'verify',
          '--candidate',
          candidate,
          '--expected-verifier-sha',
          badPin,
          '--json'
        ],
        {
          stdout: { write: (text) => (out.stdout += text) },
          stderr: { write: (text) => (out.stderr += text) }
        }
      )
      expect(exitCode).toBe(2)
      expect(JSON.parse(out.stdout)).toMatchObject({
        ok: false,
        refused: { code: 'verifier_sha_mismatch' }
      })

      if (process.platform !== 'win32') {
        symlinkSync('/etc/hosts', path.join(repo, 'verify', 'link'))
        git(repo, 'add', '-A')
        git(repo, 'commit', '-q', '-m', 'Add symlink')
        await expectRefusal(
          runEndStateVerifier({
            repoRoot: repo,
            baseRef: 'HEAD',
            verifierDir: 'verify',
            candidatePath: candidate
          }),
          'verifier_unsafe_entry'
        )
      }
    },
    TEST_TIMEOUT_MS
  )
})
