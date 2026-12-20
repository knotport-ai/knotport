#!/usr/bin/env node
// Track C Live Runner: counterbalanced isolated execution over C-Core tasks with real
// OrchestrationDb seeding, headless knotportd boot (or --stub driver in CI), condition
// controllers, WAL->DELETE read-only snapshots, baseRef exporters, and immutable verify.mjs.

import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { BenchmarkProcessRegistry, createConditionSet } from '../conditions/index.mjs'
import { C_CORE_TASK_IDS, resolveCCoreTaskId } from '../exporters/index.mjs'
import {
  bootHeadlessDaemon,
  createMemoryLedger,
  materializeFixtureWorkspace,
  quiesceAndSnapshotDatabase,
  runBaseRefExporter,
  seedRealOrchestrationDb,
  seedStubState,
  terminateDaemonChildren
} from '../exporters/trial-lifecycle.mjs'
import { resolveAgentVersion } from './agent-stream.mjs'
import { buildScorecardArmEntry, computeHarnessSha, getArmDefinition } from './arms.mjs'
import { loadPriceTable, priceTrial } from './pricing.mjs'
import { createSchemaValidators, formatAjvErrors, loadTaskSpec } from './schema-validation.mjs'
import { aggregateScorecard, renderScorecardMarkdown } from './scorecard.mjs'
import { buildSeededArmSchedule, parseArmList } from './track-b.mjs'
import { loadLiveScenario, seedLiveScenario } from './track-c-live-actors.mjs'
import {
  createTrackCLiveDriver,
  prepareTrackCLiveBundle,
  TRACK_C_LIVE_WALL_BUDGET_MS
} from './track-c-live-driver.mjs'
import { runEndStateVerifier } from './verify.mjs'
import {
  findTaskDirById,
  removeSandbox,
  resolveBaseCommit,
  resolveRepoRoot
} from './verifier-checkout.mjs'
import { resolveNodeProgram } from './verifier-exec.mjs'

export {
  bootHeadlessDaemon,
  quiesceAndSnapshotDatabase,
  runBaseRefExporter,
  seedRealOrchestrationDb
} from '../exporters/trial-lifecycle.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const GRADER_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const TASKS_REL = 'benchmarks/kp-bench/tasks'
const GIT_TREE_TASKS = new Set([
  'C1.1-parallel-worktree-dependency-merge',
  'C1.3-cross-worktree-silent-break-retry',
  'C1.4-base-drift-rebase-preservation'
])

export function assertLiveTrackCAllowed(env = process.env) {
  if (env.VITEST) {
    throw new Error(
      'Refusing live Track C execution under Vitest: live trials invoke real models and daemons. Use --stub in tests.'
    )
  }
}

export function resolveTrackCTaskIds(rawTasks = 'c-core') {
  if (!rawTasks || rawTasks.trim().toLowerCase() === 'c-core') {
    return [...C_CORE_TASK_IDS]
  }
  const resolved = []
  for (const token of rawTasks
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    const canonical = resolveCCoreTaskId(token)
    if (!canonical) {
      throw new Error(`Unknown Track C-Core task "${token}". Pass "c-core" or valid C-Core IDs.`)
    }
    if (!resolved.includes(canonical)) {
      resolved.push(canonical)
    }
  }
  if (resolved.length === 0) {
    throw new Error('At least one Track C task must be selected')
  }
  return resolved
}

export function buildTrackCSchedule({
  tasks,
  arms,
  k = 3,
  seed = '42',
  model = 'claude-opus-5-5'
}) {
  const base = buildSeededArmSchedule({
    tasks: tasks.map((task) => ({ id: task.id, track: task.track, kind: 'kp-bench-task' })),
    arms,
    k,
    seed: String(seed),
    model
  })
  return base.map((entry) => ({
    ...entry,
    cellSeed: `${String(seed)}:${model}:${entry.taskId}:${entry.arm}:${entry.trial}`
  }))
}

export async function runSingleTrackCTrial({
  step,
  task,
  taskRel,
  repoRoot,
  benchRoot,
  baseCommit,
  model,
  agent,
  stub = false,
  keepFailed = false,
  tempParent = os.tmpdir(),
  wallBudgetMs = TRACK_C_LIVE_WALL_BUDGET_MS,
  tokenBudget = 2_000_000,
  priceTable,
  initDatabase = null,
  stubDriver = null,
  liveDriver = null,
  knotportdEntry = null
}) {
  const startedAt = Date.now()
  const trialRoot = realpathSync(mkdtempSync(path.join(tempParent, 'kp-track-c-trial-')))
  const homeDir = path.join(trialRoot, 'home')
  const logsDir = path.join(homeDir, 'logs')
  const workspaceDir = path.join(trialRoot, 'workspace')
  const candidateDir = GIT_TREE_TASKS.has(task.id)
    ? workspaceDir
    : path.join(trialRoot, 'candidate')
  const snapshotDir = path.join(trialRoot, 'snapshot')
  const resultsDir = path.join(trialRoot, 'results')
  for (const dir of [homeDir, logsDir, candidateDir, snapshotDir, resultsDir]) {
    mkdirSync(dir, { recursive: true })
  }
  const registry = new BenchmarkProcessRegistry()
  const conditionLogPath = path.join(logsDir, 'condition-log.jsonl')
  const ledgerPath = path.join(logsDir, 'provider-limit-ledger.json')
  const liveDbPath = path.join(homeDir, 'orchestration.db')
  const snapshotPath = path.join(snapshotDir, 'state.sqlite')
  let daemon = null
  let conditionSet = null
  let passed = false

  try {
    const fixtureSha = materializeFixtureWorkspace(task, benchRoot, workspaceDir)
    seedRealOrchestrationDb(liveDbPath, { repoRoot, initDatabase })
    // A verifier that pins a worker, an owner and a Task gets them as real rows to act on.
    const pinned = stub ? null : loadLiveScenario(repoRoot, taskRel)
    const scenario = pinned
      ? seedLiveScenario({ repoRoot, dbPath: liveDbPath, scenario: pinned, task })
      : null
    const conditions = Array.isArray(task.fixtures?.conditions) ? task.fixtures.conditions : []
    conditionSet = createConditionSet(conditions, {
      baseDrift: { repoPath: workspaceDir },
      providerLimit: { ledger: createMemoryLedger(ledgerPath), healthyAgents: ['codex', 'gemini'] },
      process: { registry },
      serve: {
        launch: ({ port, host }) =>
          spawn(
            resolveNodeProgram(),
            ['-e', `require('node:net').createServer().listen(${port}, ${JSON.stringify(host)})`],
            { stdio: 'ignore', detached: process.platform !== 'win32' }
          )
      }
    })
    await conditionSet.start()

    let usage = null
    if (!stub) {
      daemon = await bootHeadlessDaemon({ knotportdEntry, homeDir, registry })
      if (typeof liveDriver !== 'function') {
        throw new Error('Live Track C driver requires an attached liveDriver implementation')
      }
      const liveRes = await liveDriver({
        step,
        task,
        daemon,
        workspaceDir,
        homeDir,
        dbPath: liveDbPath,
        conditionSet,
        wallBudgetMs,
        tokenBudget,
        scenario
      })
      usage = liveRes?.usage ?? null
    } else if (typeof stubDriver === 'function') {
      const stubRes = await stubDriver({
        step,
        task,
        workspaceDir,
        runtimeHomeDir: homeDir,
        candidateDir,
        dbPath: liveDbPath,
        conditionSet,
        registry
      })
      for (const progress of stubRes?.conditionTriggers ?? []) {
        await conditionSet.fireDue(progress)
      }
      usage = stubRes?.usage ?? null
    } else {
      seedStubState(task, liveDbPath, logsDir)
      await conditionSet.fireDue({ turn: 3, worker: 'any', phase: 'mid-run', seconds: 30 })
      usage = {
        input_tokens: 1200,
        output_tokens: 300,
        cached_input_tokens: 2400,
        cache_write_input_tokens: 100
      }
    }

    for (const record of conditionSet.results) {
      appendFileSync(conditionLogPath, `${JSON.stringify(record)}\n`, 'utf8')
    }
    if (daemon) {
      await daemon.stop()
      daemon = null
    }
    quiesceAndSnapshotDatabase(liveDbPath, snapshotPath)
    const exported = await runBaseRefExporter({
      repoRoot,
      baseCommit,
      taskId: task.id,
      dbPath: snapshotPath,
      runtimeHomeDir: homeDir,
      candidateDir,
      worktreeDir: workspaceDir,
      conditionLogPath,
      tempParent: trialRoot
    })
    const verified = await runEndStateVerifier({
      repoRoot,
      baseRef: baseCommit,
      taskDir: taskRel,
      candidatePath: candidateDir,
      dbPath: snapshotPath,
      resultsDir,
      tempDir: trialRoot
    })
    passed = verified.verdict.pass === true
    const wallClockMs = Date.now() - startedAt
    const tokens = usage
      ? {
          input: usage.input_tokens ?? usage.input ?? 0,
          output: usage.output_tokens ?? usage.output ?? 0,
          cachedInput: usage.cached_input_tokens ?? usage.cachedInput ?? 0,
          cacheWrite: usage.cache_write_input_tokens ?? usage.cacheWrite ?? 0
        }
      : null
    const totalTokens = tokens
      ? tokens.input + tokens.output + tokens.cachedInput + tokens.cacheWrite
      : 0
    const budgetExceeded = wallClockMs > wallBudgetMs || totalTokens > tokenBudget
    const priced = tokens ? priceTrial({ tokens, modelId: model, priceTable }) : null
    return {
      step: step.step,
      taskId: task.id,
      track: task.track,
      arm: step.arm,
      trial: step.trial,
      model,
      agent,
      seed: step.cellSeed,
      pass: passed && !budgetExceeded,
      status: verified.status,
      checks: verified.verdict.checks,
      usage,
      tokens,
      usd: priced?.usd ?? null,
      wallClockMs,
      budgetExceeded,
      conditionLog: conditionSet.results,
      benchSha: baseCommit,
      harnessSha: computeHarnessSha(step.arm, { repoRoot }),
      verifierSha: verified.verifierSha,
      exporterSha: exported.exporterSha,
      fixtureSha,
      priceTableSha: priceTable.priceTableSha,
      trialRoot: keepFailed && !passed ? trialRoot : null,
      recordedAt: new Date().toISOString()
    }
  } finally {
    if (daemon) {
      await daemon.stop()
    }
    if (!stub) {
      await terminateDaemonChildren(homeDir)
    }
    if (conditionSet) {
      await conditionSet.dispose()
    }
    await registry.dispose()
    if (!(keepFailed && !passed)) {
      removeSandbox(trialRoot)
    }
  }
}

export async function runTrackCLive({
  repoRoot = GRADER_ROOT,
  benchRoot = BENCH_ROOT,
  tasks = 'c-core',
  arms = ['U', 'C'],
  k = 3,
  model = 'claude-opus-5-5',
  agent = 'claude',
  baseRef = 'HEAD',
  slots = 1,
  seed = '42',
  stub = false,
  live = false,
  keepFailed = false,
  outDir = null,
  tempParent = os.tmpdir(),
  wallBudgetMs = TRACK_C_LIVE_WALL_BUDGET_MS,
  tokenBudget = 2_000_000,
  initDatabase = null,
  stubDriver = null,
  liveDriver = null,
  knotportdEntry = null
} = {}) {
  if (stub === live) {
    throw new Error('Track C requires exactly one of --stub or --live')
  }
  if (live) {
    assertLiveTrackCAllowed()
  }
  const resolvedRepo = resolveRepoRoot(path.resolve(repoRoot))
  const baseCommit = resolveBaseCommit(resolvedRepo, baseRef)
  const selectedArms = (Array.isArray(arms) ? arms : parseArmList(arms)).map((id) => {
    getArmDefinition(id)
    return id
  })
  const taskIds = Array.isArray(tasks)
    ? tasks.map((id) => resolveCCoreTaskId(id) ?? id)
    : resolveTrackCTaskIds(tasks)
  const taskEntries = taskIds.map((taskId) => {
    const taskRel = findTaskDirById(resolvedRepo, baseCommit, TASKS_REL, taskId)
    return {
      taskId,
      taskRel,
      task: loadTaskSpec(path.join(resolvedRepo, ...taskRel.split('/'), 'task.yaml'))
    }
  })
  const taskMap = new Map(taskEntries.map((entry) => [entry.taskId, entry]))
  const schedule = buildTrackCSchedule({
    tasks: taskEntries.map((entry) => entry.task),
    arms: selectedArms,
    k,
    seed,
    model
  })
  const priceTable = loadPriceTable(path.join(benchRoot, 'runner', 'prices.jsonc'))
  const resolvedOut = outDir ? path.resolve(outDir) : null
  const trialsJsonlPath = resolvedOut ? path.join(resolvedOut, 'trials.jsonl') : null
  if (resolvedOut) {
    mkdirSync(resolvedOut, { recursive: true })
    writeFileSync(trialsJsonlPath, '', 'utf8')
  }
  const startedAt = new Date().toISOString()
  const trialRecords = Array.from({ length: schedule.length })
  const concurrency = Math.max(1, Math.min(8, Number(slots) || 1))
  let managedBundle = null
  let effectiveKnotportdEntry = knotportdEntry
  let effectiveLiveDriver = liveDriver
  if (live && (!effectiveKnotportdEntry || !effectiveLiveDriver)) {
    managedBundle = await prepareTrackCLiveBundle(resolvedRepo)
    effectiveKnotportdEntry ??= managedBundle.knotportdEntry
    effectiveLiveDriver ??= createTrackCLiveDriver({
      arms: selectedArms,
      agent,
      model,
      bundle: managedBundle,
      transcriptDir: resolvedOut ? path.join(resolvedOut, 'transcripts') : null,
      repoRoot: resolvedRepo
    })
  }
  try {
    let cursor = 0
    async function worker() {
      while (cursor < schedule.length) {
        const index = cursor
        cursor += 1
        const step = schedule[index]
        const entry = taskMap.get(step.taskId)
        const record = await runSingleTrackCTrial({
          step,
          task: entry.task,
          taskRel: entry.taskRel,
          repoRoot: resolvedRepo,
          benchRoot,
          baseCommit,
          model,
          agent,
          stub,
          keepFailed,
          tempParent,
          wallBudgetMs,
          tokenBudget,
          priceTable,
          initDatabase,
          stubDriver,
          liveDriver: effectiveLiveDriver,
          knotportdEntry: effectiveKnotportdEntry
        })
        trialRecords[index] = record
        if (trialsJsonlPath) {
          appendFileSync(trialsJsonlPath, `${JSON.stringify(record)}\n`, 'utf8')
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(concurrency, schedule.length) }, () => worker())
    )
  } finally {
    managedBundle?.dispose()
  }

  const scorecardArms = selectedArms.map((id) =>
    buildScorecardArmEntry({
      id,
      model,
      agent,
      agentVersion: stub ? 'stub-1.0.0' : resolveAgentVersion(agent),
      harnessSha: computeHarnessSha(id, { repoRoot: resolvedRepo })
    })
  )
  const scorecard = aggregateScorecard({
    benchSha: baseCommit,
    harnessSha: scorecardArms[0]?.harnessSha ?? baseCommit,
    priceTable,
    fixtureSha: trialRecords[0]?.fixtureSha ?? null,
    run: { startedAt, finishedAt: new Date().toISOString(), k, seed: String(seed), stubRun: stub },
    arms: scorecardArms,
    verdicts: trialRecords.map((rec) => ({
      taskId: rec.taskId,
      track: rec.track,
      arm: rec.arm,
      model: rec.model,
      verifierSha: rec.verifierSha,
      pass: rec.pass,
      durationMs: rec.wallClockMs,
      usage: rec.usage
    })),
    notes: [
      `Track C run (${taskEntries.length} tasks, arms=${selectedArms.join(',')}, k=${k}, slots=${concurrency}).`,
      ...(stub ? ['Executed with deterministic --stub driver (not publishable).'] : [])
    ]
  })
  const validators = createSchemaValidators(path.join(benchRoot, 'schema'))
  if (!validators.validateScorecard(scorecard)) {
    throw new Error(
      `Track C generated invalid scorecard: ${formatAjvErrors(validators.validateScorecard.errors).join('; ')}`
    )
  }
  const markdown = renderScorecardMarkdown(scorecard)
  if (resolvedOut) {
    writeFileSync(
      path.join(resolvedOut, 'scorecard.json'),
      `${JSON.stringify(scorecard, null, 2)}\n`,
      'utf8'
    )
    writeFileSync(path.join(resolvedOut, 'scorecard.md'), markdown, 'utf8')
    writeFileSync(
      path.join(resolvedOut, 'schedule.json'),
      `${JSON.stringify({ seed: String(seed), model, arms: selectedArms, k, schedule }, null, 2)}\n`,
      'utf8'
    )
  }
  return { schedule, trials: trialRecords, scorecard, markdown }
}

const VALUE_FLAGS = new Set([
  'tasks',
  'arms',
  'k',
  'model',
  'agent',
  'base-ref',
  'slots',
  'seed',
  'out',
  'repo-root',
  'temp-dir',
  'wall-budget-ms',
  'token-budget',
  'knotportd-entry'
])
const BOOL_FLAGS = new Set(['stub', 'live', 'keep-failed'])

export function parseTrackCArgs(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const name = token.startsWith('--') ? token.slice(2) : null
    if (name && BOOL_FLAGS.has(name)) {
      flags.set(name, true)
    } else if (name && VALUE_FLAGS.has(name) && argv[index + 1] !== undefined) {
      flags.set(name, argv[index + 1])
      index += 1
    } else {
      throw new Error(`Unknown or incomplete argument: ${token}`)
    }
  }
  return {
    tasks: flags.get('tasks') ?? 'c-core',
    arms: flags.has('arms') ? parseArmList(flags.get('arms')) : ['U', 'C'],
    k: flags.has('k') ? Number.parseInt(flags.get('k'), 10) : 3,
    model: flags.get('model') ?? 'claude-opus-5-5',
    agent: flags.get('agent') ?? 'claude',
    baseRef: flags.get('base-ref') ?? 'HEAD',
    slots: flags.has('slots') ? Number.parseInt(flags.get('slots'), 10) : 1,
    seed: flags.get('seed') ?? '42',
    outDir: flags.get('out') ?? null,
    repoRoot: flags.get('repo-root') ?? GRADER_ROOT,
    tempParent: flags.get('temp-dir') ?? os.tmpdir(),
    wallBudgetMs: flags.has('wall-budget-ms')
      ? Number.parseInt(flags.get('wall-budget-ms'), 10)
      : TRACK_C_LIVE_WALL_BUDGET_MS,
    tokenBudget: flags.has('token-budget')
      ? Number.parseInt(flags.get('token-budget'), 10)
      : 2_000_000,
    knotportdEntry: flags.get('knotportd-entry') ?? null,
    stub: flags.get('stub') === true,
    live: flags.get('live') === true,
    keepFailed: flags.get('keep-failed') === true
  }
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const result = await runTrackCLive(parseTrackCArgs(argv))
    console.log(
      `Track C completed (${result.trials.length} trial(s), unpublishable=${result.scorecard.unpublishable})`
    )
    return 0
  } catch (error) {
    console.error(`Track C error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
