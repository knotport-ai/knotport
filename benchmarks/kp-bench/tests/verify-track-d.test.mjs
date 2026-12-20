import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runEndStateVerifier, VerifierRefusalError } from '../runner/verify.mjs'
import { declaredExecScripts } from '../runner/verifier-checkout.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const TEST_TIMEOUT_MS = 120_000
const D4_REL = 'benchmarks/kp-bench/tasks/D/D4-terminal-throughput'
const D8_REL = 'benchmarks/kp-bench/tasks/D/D8-perf-contracts'
const SUPPORT_FILES = [
  'benchmarks/kp-bench/runner/track-d-verdict.mjs',
  'config/scripts/performance/measurement/compare-benchmark-artifacts.mjs',
  'config/scripts/performance/terminal-reporting'
]

const tempDirs = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'kp',
      GIT_AUTHOR_EMAIL: 'kp@example.com',
      GIT_COMMITTER_NAME: 'kp',
      GIT_COMMITTER_EMAIL: 'kp@example.com'
    }
  }).trim()
}

/** A throwaway repository holding real Track D tasks and their support modules at one commit. */
function createTrackDRepo() {
  const repo = makeTempDir('kp-verify-d-repo-')
  git(repo, 'init', '-q', '-b', 'main')
  for (const rel of [D4_REL, D8_REL, ...SUPPORT_FILES]) {
    cpSync(path.join(REPO_ROOT, rel), path.join(repo, rel), { recursive: true })
  }
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'Track D tasks')
  return repo
}

function writeArtifact(dir, name, value) {
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
  return file
}

describe('immutable runner: Track D file candidates', () => {
  it(
    'accepts a file candidate for D8 and grades it against the committed known-failures list',
    async () => {
      const repo = createTrackDRepo()
      const candidate = writeArtifact(makeTempDir('kp-d8-candidate-'), 'perf.json', {
        success: true,
        numTotalTests: 3,
        numPassedTests: 3,
        numFailedTests: 0,
        numFailedTestSuites: 0,
        testResults: [{ name: '/x/a.performance.test.ts', status: 'passed', assertionResults: [] }]
      })
      const result = await runEndStateVerifier({
        repoRoot: repo,
        taskDir: path.join(repo, D8_REL),
        candidatePath: candidate,
        sandbox: 'none'
      })
      expect(result.status).toBe('scored')
      expect(result.candidateKind).toBe('file')
      expect(result.verdict.pass).toBe(true)
      expect(result.verdict.metrics.fixedKnownFailures).toBeGreaterThan(0)
      expect(result.supportModules).toContain('benchmarks/kp-bench/runner/track-d-verdict.mjs')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'refuses a directory candidate for a file-graded task',
    async () => {
      const repo = createTrackDRepo()
      await expect(
        runEndStateVerifier({
          repoRoot: repo,
          taskDir: path.join(repo, D8_REL),
          candidatePath: makeTempDir('kp-d8-dir-'),
          sandbox: 'none'
        })
      ).rejects.toBeInstanceOf(VerifierRefusalError)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'runs D4 budget scripts from the base ref, never the candidate checkout',
    async () => {
      expect(declaredExecScripts("export const EXEC_SCRIPTS = Object.freeze(['a/b.mjs'])")).toEqual(
        ['a/b.mjs']
      )
      expect(() =>
        declaredExecScripts("export const EXEC_SCRIPTS = Object.freeze(['../x.mjs'])")
      ).toThrow(/repo-relative/)
      const repo = createTrackDRepo()
      // Tamper with the working tree after the base commit: the grader must not see this.
      writeFileSync(
        path.join(
          repo,
          'config/scripts/performance/terminal-reporting/check-terminal-perf-report-budgets.mjs'
        ),
        'process.exit(0)\n'
      )
      const candidate = writeArtifact(makeTempDir('kp-d4-candidate-'), 'report.json', {
        suites: []
      })
      const result = await runEndStateVerifier({
        repoRoot: repo,
        taskDir: path.join(repo, D4_REL),
        candidatePath: candidate,
        sandbox: 'none'
      })
      expect(result.status).toBe('scored')
      expect(result.supportModules).toEqual(
        expect.arrayContaining([
          'config/scripts/performance/terminal-reporting/check-terminal-perf-report-budgets.mjs',
          'config/scripts/performance/terminal-reporting/terminal-perf-report-annotations.mjs'
        ])
      )
      expect(result.supportClosureSha).toMatch(/^[0-9a-f]{64}$/)
      const budget = result.verdict.checks.find(
        (check) => check.id === 'terminal-perf-report-budgets'
      )
      expect(budget.detail).not.toMatch(/Cannot find module/)
    },
    TEST_TIMEOUT_MS
  )
})
