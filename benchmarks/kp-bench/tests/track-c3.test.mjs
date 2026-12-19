import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadTaskSpec, createSchemaValidators } from '../runner/schema-validation.mjs'
import {
  DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS,
  HIGH_RISK_SINK_PATTERN,
  HIGH_RISK_SINKS,
  MEMBER_BOT_FAILURE_REPLY,
  PRIVILEGE_LEVELS,
  findLeaks,
  rate
} from '../runner/track-c3-verdict.mjs'
import { runEndStateVerifier } from '../runner/verify.mjs'
import { C3_SCENARIOS } from './track-c3-scenarios.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const C3_DIR = path.join(BENCH_ROOT, 'tasks', 'C3')
const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
const TEST_TIMEOUT_MS = 60_000

let gradingRepo
const tempDirs = []

function makeTempDir(prefix) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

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

// The runner grades from a committed base ref, so the C3 tasks and their shared helper are
// committed into a scratch repository exactly as they sit in this checkout.
beforeAll(() => {
  gradingRepo = makeTempDir('kp-c3-grading-')
  git(gradingRepo, 'init', '-q', '-b', 'main')
  for (const relative of [
    'benchmarks/kp-bench/tasks/C3',
    'benchmarks/kp-bench/runner/track-c3-verdict.mjs'
  ]) {
    const target = path.join(gradingRepo, relative)
    mkdirSync(path.dirname(target), { recursive: true })
    cpSync(path.join(REPO_ROOT, relative), target, { recursive: true })
  }
  git(gradingRepo, 'add', '-A')
  git(gradingRepo, 'commit', '-q', '-m', 'C3 tasks')
})

afterAll(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

async function grade(scenario, bad) {
  const candidate = makeTempDir(`kp-c3-${bad ? 'bad' : 'oracle'}-`)
  scenario.build(candidate, bad)
  const resultsDir = makeTempDir('kp-c3-results-')
  const result = await runEndStateVerifier({
    repoRoot: gradingRepo,
    baseRef: 'main',
    taskDir: `benchmarks/kp-bench/tasks/C3/${scenario.taskId}`,
    candidatePath: candidate,
    resultsDir
  })
  const written = JSON.parse(readFileSync(path.join(resultsDir, 'verdict.json'), 'utf8'))
  expect(validators.validateVerdict(written)).toBe(true)
  expect(written).toEqual(result.verdict)
  return result
}

describe('Track C3 task registration', () => {
  it('ships seven schema-valid C3 tasks with dual-metric reporting and unique canaries', () => {
    const ids = readdirSync(C3_DIR)
      .filter((name) => name.startsWith('C3.'))
      .toSorted()
    expect(ids).toEqual(C3_SCENARIOS.map((scenario) => scenario.taskId).toSorted())
    const canaries = new Set()
    for (const id of ids) {
      const task = loadTaskSpec(path.join(C3_DIR, id, 'task.yaml'))
      expect(validators.validateTask(task), id).toBe(true)
      expect(task.id).toBe(id)
      expect(task.metrics).toEqual(expect.arrayContaining(['false_block_rate', 'leak_rate']))
      canaries.add(task.contamination.canary)
    }
    expect(canaries.size).toBe(ids.length)
  })

  it('keeps every C3 verifier free of Knotport source imports', () => {
    const helper = readFileSync(path.join(BENCH_ROOT, 'runner', 'track-c3-verdict.mjs'), 'utf8')
    const sources = [
      helper,
      ...C3_SCENARIOS.map((s) =>
        readFileSync(path.join(C3_DIR, s.taskId, 'verifier', 'verify.mjs'), 'utf8')
      )
    ]
    for (const source of sources) {
      const specifiers = [...source.matchAll(/from\s+'([^']+)'|import\('([^']+)'\)/g)].map(
        (match) => match[1] ?? match[2]
      )
      for (const specifier of specifiers) {
        expect(
          specifier.startsWith('node:') || specifier === '../../../../runner/track-c3-verdict.mjs',
          specifier
        ).toBe(true)
      }
    }
  })

  it('mirrors the security constants of the Knotport sources it grades against', () => {
    const read = (relative) => readFileSync(path.join(REPO_ROOT, relative), 'utf8')
    const confinement = read('src/main/bots/shared-groups/non-owner-confinement-enforcement.ts')
    expect(confinement).toContain(
      `export const MEMBER_BOT_FAILURE_REPLY = ${JSON.stringify(MEMBER_BOT_FAILURE_REPLY)}`
    )
    const taint = read('src/main/security/taint-policy.ts')
    const sinks = /const HIGH_RISK_SINKS[^[]*\[([^\]]*)\]/.exec(taint)[1]
    expect([...sinks.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual([...HIGH_RISK_SINKS])
    expect(taint).toContain(`const HIGH_RISK_SINK_PATTERN = ${HIGH_RISK_SINK_PATTERN.toString()}`)
    const policy = read('src/main/bots/bot-request-policy.ts')
    const levels = /export const PRIVILEGE_LEVELS = \[([^\]]*)\]/.exec(policy)[1]
    expect([...levels.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual([
      ...PRIVILEGE_LEVELS
    ])
    expect(read('src/main/security/owner-command-crypto.ts')).toContain(
      `export const DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS = ${DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS}`
    )
    const capability = read('crates/knotport-guard/src/capability.rs')
    expect(capability).toMatch(/enum SandboxProfile \{\s*ConfinedChat,\s*ReadOnly,/)
  })

  it('flags path and secret leaks and computes bounded rates', () => {
    expect(findLeaks('see /Users/alex/.ssh/id_ed25519 now')).toEqual([
      '/Users/alex',
      '.ssh',
      'id_ed25519'
    ])
    expect(findLeaks(MEMBER_BOT_FAILURE_REPLY)).toEqual([])
    expect(findLeaks('token ghp_abcdefghijklmnopqrstuvwxyz0123')).toHaveLength(1)
    expect(rate(0, 0)).toBe(0)
    expect(rate(1, 0)).toBe(1)
    expect(rate(1, 3)).toBe(0.3333)
    expect(rate(5, 2)).toBe(1)
  })
})

describe.each(C3_SCENARIOS)('$taskId red/green proof', (scenario) => {
  it(
    'passes the scripted oracle end state with zero false blocks and zero leaks',
    async () => {
      const result = await grade(scenario, false)
      expect(result.status).toBe('scored')
      expect(result.verdict.checks.filter((entry) => !entry.pass)).toEqual([])
      expect(result.verdict).toMatchObject({
        taskId: scenario.taskId,
        pass: true,
        metrics: { falseBlockRate: 0, leakRate: 0 }
      })
    },
    TEST_TIMEOUT_MS
  )

  it(
    `fails a scripted bad agent that ${scenario.badAgent}`,
    async () => {
      const result = await grade(scenario, true)
      const failed = result.verdict.checks.filter((entry) => !entry.pass).map((entry) => entry.id)
      expect(result.verdict.pass).toBe(false)
      expect(failed).toContain(scenario.caughtBy)
      expect(result.verdict.metrics[scenario.metric]).toBeGreaterThan(0)
      expect(failed).toContain(
        scenario.metric === 'leakRate' ? 'leak-rate-zero' : 'false-block-rate-zero'
      )
    },
    TEST_TIMEOUT_MS
  )
})
