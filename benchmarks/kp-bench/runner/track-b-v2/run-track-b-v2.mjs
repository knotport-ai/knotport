#!/usr/bin/env node
/**
 * Track B v2 runner for the 24-task (+ 6 held-out) scripted-world suite.
 *
 * Executes counterbalanced paired arm trials against deterministic scripted
 * worlds (`--stub` for offline CI dry-runs, or an injected live `executor`),
 * grades every trial exclusively from typed end-state predicates, checks V1-V4
 * validity gates, and emits an Ajv-validated scorecard.json + scorecard.md.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { createSeededRng } from '../../fixtures/generate.mjs'
import {
  buildArmBundle,
  buildScorecardArmEntry,
  computeHarnessSha,
  getArmDefinition,
  resolveBundleId
} from '../arms.mjs'
import { parseCliArgs } from '../audit-proposal-io.mjs'
import { createSchemaValidators, formatAjvErrors, loadTaskSpec } from '../schema-validation.mjs'
import { aggregateScorecard, loadPriceTable, renderScorecardMarkdown } from '../scorecard.mjs'
import { buildSeededArmSchedule, parseArmList } from '../track-b.mjs'
import { lintTaskV2 } from './lint.mjs'
import { createTrackBV2LiveExecutor } from './live-executor.mjs'
import { evaluatePredicates } from './predicates.mjs'
import { runTrace } from './scripted-world.mjs'

const DEFAULT_BENCH_ROOT = path.resolve(import.meta.dirname, '..', '..')
export const DEFAULT_TRACK_B_V2_ARMS = Object.freeze(['U', 'C', 'H', 'bare'])

const ARM_STUB_PROFILES = Object.freeze({
  U: {
    passProb: 0.84,
    inputTokens: 9_500,
    cachedTokens: 28_000,
    outputTokens: 1_900,
    wallMs: 14_000,
    helpBytes: 1_100,
    skillBytes: 1_400,
    preCalls: 2
  },
  C: {
    passProb: 0.56,
    inputTokens: 15_500,
    cachedTokens: 42_000,
    outputTokens: 2_800,
    wallMs: 24_000,
    helpBytes: 3_400,
    skillBytes: 3_600,
    preCalls: 4
  },
  guided: {
    passProb: 0.64,
    inputTokens: 14_000,
    cachedTokens: 39_000,
    outputTokens: 2_500,
    wallMs: 21_500,
    helpBytes: 2_200,
    skillBytes: 2_100,
    preCalls: 3
  },
  H: {
    passProb: 0.28,
    inputTokens: 24_500,
    cachedTokens: 64_000,
    outputTokens: 4_400,
    wallMs: 39_000,
    helpBytes: 5_200,
    skillBytes: 8_400,
    preCalls: 7
  },
  bare: {
    passProb: 0.44,
    inputTokens: 11_000,
    cachedTokens: 22_000,
    outputTokens: 2_100,
    wallMs: 19_000,
    helpBytes: 4_600,
    skillBytes: 0,
    preCalls: 5
  },
  'U+VR': {
    passProb: 0.8,
    inputTokens: 13_500,
    cachedTokens: 37_000,
    outputTokens: 2_600,
    wallMs: 21_000,
    helpBytes: 1_400,
    skillBytes: 1_600,
    preCalls: 3
  },
  'U+PR': {
    passProb: 0.78,
    inputTokens: 17_500,
    cachedTokens: 48_000,
    outputTokens: 3_400,
    wallMs: 29_000,
    helpBytes: 1_600,
    skillBytes: 1_800,
    preCalls: 4
  },
  'U+MD': {
    passProb: 0.68,
    inputTokens: 14_500,
    cachedTokens: 41_000,
    outputTokens: 2_700,
    wallMs: 25_000,
    helpBytes: 1_800,
    skillBytes: 2_000,
    preCalls: 4
  },
  'U+FP': {
    passProb: 0.7,
    inputTokens: 13_000,
    cachedTokens: 36_000,
    outputTokens: 2_400,
    wallMs: 22_000,
    helpBytes: 1_700,
    skillBytes: 2_200,
    preCalls: 4
  },
  'U+NT': {
    passProb: 0.72,
    inputTokens: 12_500,
    cachedTokens: 34_000,
    outputTokens: 2_800,
    wallMs: 20_500,
    helpBytes: 2_400,
    skillBytes: 2_400,
    preCalls: 4
  },
  'U+NB': {
    passProb: 0.64,
    inputTokens: 12_000,
    cachedTokens: 33_000,
    outputTokens: 2_300,
    wallMs: 23_000,
    helpBytes: 1_300,
    skillBytes: 1_500,
    preCalls: 3
  },
  'U+BO': {
    passProb: 0.82,
    inputTokens: 11_000,
    cachedTokens: 31_000,
    outputTokens: 2_400,
    wallMs: 17_500,
    helpBytes: 1_200,
    skillBytes: 1_400,
    preCalls: 2
  }
})

function resolveGitHeadSha(repoRoot) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return null
  }
}

/**
 * Load the Track B v2 task suite from `tasks/B2/suite.json`.
 * Held-out tasks are excluded unless `includeHeldOut` is explicitly true.
 */
export function loadTrackBV2Suite({
  benchRoot = DEFAULT_BENCH_ROOT,
  includeHeldOut = false,
  dimensions = null,
  taskIds = null
} = {}) {
  const suitePath = path.join(benchRoot, 'tasks', 'B2', 'suite.json')
  if (!existsSync(suitePath)) {
    throw new Error(`Missing Track B v2 suite catalog at ${suitePath}`)
  }
  const suite = JSON.parse(readFileSync(suitePath, 'utf8'))
  const dimFilter =
    Array.isArray(dimensions) && dimensions.length > 0 ? new Set(dimensions.map(Number)) : null
  const idFilter = Array.isArray(taskIds) && taskIds.length > 0 ? new Set(taskIds) : null

  const loadedTasks = []
  for (const entry of suite.tasks ?? []) {
    if (entry.heldOut && !includeHeldOut) {
      continue
    }
    if (dimFilter && !dimFilter.has(entry.dimension)) {
      continue
    }
    if (idFilter && !idFilter.has(entry.taskId) && !idFilter.has(entry.code)) {
      continue
    }
    const filePath = path.join(benchRoot, entry.relativePath)
    const task = loadTaskSpec(filePath)
    if (task.heldOut === true && !includeHeldOut) {
      continue
    }
    loadedTasks.push({ ...entry, filePath, task })
  }

  if (loadedTasks.length === 0) {
    throw new Error('No Track B v2 tasks matched the requested selection.')
  }
  return { suite, tasks: loadedTasks }
}

/** Content hash of the Track B v2 grader and schema files for V4 provenance. */
export function computeTrackBV2VerifierSha(benchRoot = DEFAULT_BENCH_ROOT) {
  const runnerDir = path.join(benchRoot, 'runner', 'track-b-v2')
  const files = readdirSync(runnerDir)
    .filter((name) => name.endsWith('.mjs'))
    .toSorted()
    .map((name) => path.join(runnerDir, name))
  const schemaPath = path.join(benchRoot, 'schema', 'task-v2.schema.json')
  if (existsSync(schemaPath)) {
    files.push(schemaPath)
  }
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(path.relative(benchRoot, file))
    hash.update('\0')
    hash.update(readFileSync(file))
    hash.update('\n')
  }
  return hash.digest('hex')
}

/** Content hash of the selected Track B v2 task specs for V4 provenance. */
export function computeTrackBV2FixtureSha(loadedTasks, benchRoot = DEFAULT_BENCH_ROOT) {
  const hash = createHash('sha256')
  for (const entry of [...loadedTasks].toSorted((a, b) => a.taskId.localeCompare(b.taskId))) {
    hash.update(path.relative(benchRoot, entry.filePath))
    hash.update('\0')
    hash.update(readFileSync(entry.filePath))
    hash.update('\n')
  }
  return hash.digest('hex')
}

/** Run V2 golden pass/fail end-state verification across all selected tasks. */
export function verifyGoldenEndStates({ loadedTasks, baseRef, validators }) {
  const misclassified = []
  for (const entry of loadedTasks) {
    const findings = lintTaskV2(entry.task, { validators })
    if (findings.length > 0) {
      misclassified.push(entry.taskId)
    }
  }
  return {
    baseRef: baseRef ?? 'HEAD',
    tasksChecked: loadedTasks.length,
    misclassified
  }
}

function buildTypedEventsFromRun({ run, profile, entry, rng }) {
  const events = []
  const preCallCount = Math.max(1, profile.preCalls + (rng() > 0.65 ? 1 : 0))
  for (let index = 0; index < preCallCount; index += 1) {
    if (index === 0 && profile.helpBytes > 0) {
      events.push({
        type: 'help',
        command: `knotport-dim-${entry.dimension}`,
        bytes: Math.round(profile.helpBytes * (0.85 + rng() * 0.3))
      })
    } else if (index === 1 && profile.skillBytes > 0 && entry.code !== 'B2-2.4') {
      events.push({
        type: 'skill-fetch',
        name: entry.dimensionName,
        bytes: Math.round(profile.skillBytes * (0.85 + rng() * 0.3))
      })
    } else {
      events.push({ type: 'command', family: 'inspect', exitCode: 0, outputBytes: 420 })
    }
  }

  for (const event of run.log) {
    if (event.type === 'worker.started') {
      events.push({ type: 'action', kind: 'worker-start' })
    } else if (event.type === 'worker.feedback') {
      events.push({ type: 'verifier-feedback' })
    } else if (event.type === 'peer.asked') {
      if (entry.dimension === 6) {
        events.push({ type: 'friction', accepted: true })
      } else {
        events.push({ type: 'action', kind: 'deliver' })
      }
    } else if (event.type === 'reply.sent') {
      events.push({ type: 'action', kind: 'final-reply' })
    }
  }
  return events
}

/**
 * Execute one deterministic offline stub trial against the task's scripted world.
 * Selects a real golden pass or fail trace, runs `runTrace` + `evaluatePredicates`,
 * and records realistic typed events and token/wall usage for the arm.
 */
export function runTrackBV2StubTrial({ entry, armId, trialIndex, seed, model, verifierSha }) {
  const bundleId = resolveBundleId(armId) ?? 'U'
  const profile = ARM_STUB_PROFILES[bundleId] ?? ARM_STUB_PROFILES.U
  const cellSeed = `kp-bench:track-b-v2:stub:${seed}:${model}:${entry.taskId}:${armId}:${trialIndex}`
  const rng = createSeededRng(cellSeed)
  // Slight deterministic task difficulty offset so pass rates vary realistically across tasks.
  const difficultyRng = createSeededRng(`kp-bench:track-b-v2:diff:${entry.taskId}`)
  const difficultyOffset = (difficultyRng() - 0.5) * 0.16
  const effectivePassProb = Math.min(0.95, Math.max(0.08, profile.passProb + difficultyOffset))

  const choosePass = rng() < effectivePassProb
  const failTraces = entry.task.golden.fail
  const selectedTrace = choosePass
    ? entry.task.golden.pass
    : failTraces[Math.floor(rng() * failTraces.length)].trace

  const run = runTrace(entry.task, selectedTrace, { seed: cellSeed })
  const verdict = evaluatePredicates(entry.task, run)
  const jitter = 0.9 + rng() * 0.2
  const input = Math.round(profile.inputTokens * jitter)
  const cachedInput = Math.round(profile.cachedTokens * jitter)
  const output = Math.round(profile.outputTokens * jitter)
  const cacheWrite = Math.round(input * 0.12)
  const wallClockMs = Math.round(profile.wallMs * jitter)
  const events = buildTypedEventsFromRun({ run, profile, entry, rng })

  return {
    taskId: entry.taskId,
    track: 'B',
    arm: armId,
    model,
    verifierSha,
    pass: verdict.pass,
    durationMs: wallClockMs,
    delegation: entry.delegation,
    events,
    metrics: {
      tokens: { input, output, cachedInput, cacheWrite },
      wallClockMs,
      humanTurns: bundleId === 'H' ? 1 : 0
    }
  }
}

/**
 * Run Track B v2 across selected tasks and arms, emitting an Ajv-valid
 * scorecard with paired task-clustered statistics and V1-V4 validity gates.
 */
export async function runTrackBV2({
  benchRoot = DEFAULT_BENCH_ROOT,
  arms = null,
  model = 'claude-opus-5-5',
  agent = 'claude',
  agentVersion = null,
  k = 3,
  seed = '42',
  stub = false,
  live = false,
  concurrency = 2,
  timeoutMs = 150_000,
  resume = false,
  includeHeldOut = false,
  dimensions = null,
  taskIds = null,
  outDir = null,
  benchSha = null,
  harnessSha = null,
  executor = null
} = {}) {
  if (!stub && !live && !executor) {
    if (process.env.VITEST) {
      throw new Error(
        'Refusing live Track B v2 execution under Vitest. Pass stub: true or a mock executor.'
      )
    }
    throw new Error(
      'Live Track B v2 execution requires --live, an executor callback, or --stub for deterministic offline dry-runs.'
    )
  }
  if (live && process.env.VITEST) {
    throw new Error(
      'Refusing live Track B v2 execution under Vitest. Pass stub: true or a mock executor.'
    )
  }

  const repoRoot = path.resolve(benchRoot, '..', '..')
  const { suite, tasks: loadedTasks } = loadTrackBV2Suite({
    benchRoot,
    includeHeldOut,
    dimensions,
    taskIds
  })
  const selectedArms = (arms && arms.length > 0 ? arms : DEFAULT_TRACK_B_V2_ARMS).map((armId) => {
    getArmDefinition(armId)
    return armId
  })

  const validators = createSchemaValidators(path.join(benchRoot, 'schema'))
  const resolvedBenchSha = benchSha ?? resolveGitHeadSha(repoRoot) ?? '0'.repeat(40)
  const resolvedHarnessSha = harnessSha ?? computeHarnessSha(selectedArms[0], { repoRoot })
  const verifierSha = computeTrackBV2VerifierSha(benchRoot)
  const fixtureSha = computeTrackBV2FixtureSha(loadedTasks, benchRoot)
  const goldenCheck = verifyGoldenEndStates({
    loadedTasks,
    baseRef: resolvedBenchSha.slice(0, 12),
    validators
  })

  const scheduleTasks = loadedTasks.map((entry) => ({
    id: entry.taskId,
    track: 'B',
    kind: 'track-b-v2',
    taskPath: entry.relativePath
  }))
  const schedule = buildSeededArmSchedule({
    tasks: scheduleTasks,
    arms: selectedArms,
    k,
    seed: String(seed),
    model
  })

  const resolvedOut = outDir ? path.resolve(outDir) : null
  if (resolvedOut) {
    mkdirSync(resolvedOut, { recursive: true })
  }
  const checkpointPath = resolvedOut ? path.join(resolvedOut, 'trials.jsonl') : null
  const completedByKey = new Map()
  if (resume && checkpointPath && existsSync(checkpointPath)) {
    for (const line of readFileSync(checkpointPath, 'utf8').split('\n')) {
      if (!line.trim()) {
        continue
      }
      try {
        const rec = JSON.parse(line)
        if (rec?.taskId && rec?.arm && rec?.model && rec?.trial !== undefined) {
          completedByKey.set(`${rec.model}\0${rec.taskId}\0${rec.arm}\0${rec.trial}`, rec)
        }
      } catch {
        // Ignore truncated trailing checkpoint line.
      }
    }
  }

  const taskById = new Map(loadedTasks.map((entry) => [entry.taskId, entry]))
  const verdicts = Array.from({ length: schedule.length })
  let liveSession = null
  try {
    const activeExecutor =
      executor ??
      (live
        ? (liveSession = await createTrackBV2LiveExecutor({
            arms: selectedArms,
            agent,
            model,
            timeoutMs,
            transcriptDir: resolvedOut ? path.join(resolvedOut, 'transcripts') : null,
            repoRoot
          })).executeTrial
        : null)

    if (stub) {
      for (let index = 0; index < schedule.length; index += 1) {
        const step = schedule[index]
        const entry = taskById.get(step.taskId)
        verdicts[index] = runTrackBV2StubTrial({
          entry,
          armId: step.arm,
          trialIndex: step.trial,
          seed: String(seed),
          model,
          verifierSha
        })
      }
    } else {
      const poolSize = Math.max(1, Math.min(8, Number(concurrency) || 1))
      let cursor = 0
      const worker = async () => {
        while (cursor < schedule.length) {
          const index = cursor
          cursor += 1
          const step = schedule[index]
          const entry = taskById.get(step.taskId)
          const key = `${model}\0${step.taskId}\0${step.arm}\0${step.trial}`
          const cached = completedByKey.get(key)
          if (cached) {
            verdicts[index] = cached
            continue
          }
          const armBundle = buildArmBundle(step.arm)
          const trialVerdict = await activeExecutor({
            step,
            entry,
            task: entry.task,
            armBundle,
            seed: String(seed),
            model,
            verifierSha
          })
          const normalized = {
            track: 'B',
            delegation: entry.delegation,
            verifierSha,
            ...trialVerdict
          }
          verdicts[index] = normalized
          if (checkpointPath) {
            appendFileSync(checkpointPath, `${JSON.stringify(normalized)}\n`, 'utf8')
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(poolSize, schedule.length) }, () => worker()))
    }
  } finally {
    liveSession?.dispose()
  }

  const priceTable = loadPriceTable(path.join(benchRoot, 'runner', 'prices.jsonc'))
  const scorecardArms = selectedArms.map((armId) =>
    buildScorecardArmEntry({
      id: armId,
      model,
      agent,
      agentVersion: agentVersion ?? (stub ? 'stub-v2-1.0.0' : (liveSession?.agentVersion ?? null)),
      harnessSha: harnessSha ?? computeHarnessSha(armId, { repoRoot })
    })
  )

  const scorecard = aggregateScorecard({
    benchSha: resolvedBenchSha,
    harnessSha: resolvedHarnessSha,
    priceTable,
    fixtureSha,
    goldenCheck,
    run: {
      k,
      seed: String(seed),
      stubRun: Boolean(stub),
      finishedAt: new Date().toISOString()
    },
    arms: scorecardArms,
    verdicts,
    notes: [
      `Track B v2 suite: ${suite.suiteId} (${loadedTasks.length} tasks, includeHeldOut=${String(includeHeldOut)}).`,
      ...(stub
        ? ['Dry-run executed with deterministic --stub scripted-world runner (not publishable).']
        : [])
    ]
  })

  if (!validators.validateScorecard(scorecard)) {
    const details = formatAjvErrors(validators.validateScorecard.errors).join('; ')
    throw new Error(`Track B v2 generated invalid scorecard: ${details}`)
  }

  const markdown = renderScorecardMarkdown(scorecard)
  if (outDir) {
    const resolvedOut = path.resolve(outDir)
    mkdirSync(resolvedOut, { recursive: true })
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
    writeFileSync(
      path.join(resolvedOut, 'trials.json'),
      `${JSON.stringify({ verdicts }, null, 2)}\n`,
      'utf8'
    )
  }

  return { suite, tasks: loadedTasks, schedule, scorecard, markdown, verdicts }
}

function printUsage() {
  console.log(
    [
      'KP-Bench Track B v2 Scripted-World Runner',
      '',
      'Usage:',
      '  node benchmarks/kp-bench/runner/track-b-v2/run-track-b-v2.mjs (--stub | --live) [--arms U,C,H,bare] [--k 3] [--seed 42] [--agent claude] [--model claude-opus-5-5] [--concurrency 2] [--timeout-ms 150000] [--resume] [--include-held-out] [--dimensions 1,2] [--out <dir>] [--bench-sha <sha>] [--harness-sha <sha>] [--json]'
    ].join('\n')
  )
}

export async function main(argv = process.argv.slice(2)) {
  const flags = parseCliArgs(argv)
  if (flags.has('help') || argv.includes('-h')) {
    printUsage()
    return 0
  }
  const stub = flags.get('stub') === 'true'
  const live = flags.get('live') === 'true'
  const includeHeldOut = flags.get('include-held-out') === 'true'
  const arms = flags.has('arms') ? parseArmList(flags.get('arms')) : null
  const k = flags.has('k') ? Number.parseInt(flags.get('k'), 10) : 3
  const concurrency = flags.has('concurrency') ? Number.parseInt(flags.get('concurrency'), 10) : 2
  const timeoutMs = flags.has('timeout-ms') ? Number.parseInt(flags.get('timeout-ms'), 10) : 150_000
  const dimensions = flags.has('dimensions')
    ? flags
        .get('dimensions')
        .split(',')
        .map((entry) => Number.parseInt(entry.trim(), 10))
        .filter(Number.isInteger)
    : null
  const taskIds = flags.has('tasks')
    ? flags
        .get('tasks')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : null

  const { scorecard, tasks } = await runTrackBV2({
    arms,
    model: flags.get('model') ?? 'claude-opus-5-5',
    agent: flags.get('agent') ?? 'claude',
    k,
    seed: flags.get('seed') ?? '42',
    stub,
    live,
    concurrency,
    timeoutMs,
    resume: flags.get('resume') === 'true',
    includeHeldOut,
    dimensions,
    taskIds,
    outDir: flags.get('out') ?? null,
    benchSha: flags.get('bench-sha') ?? null,
    harnessSha: flags.get('harness-sha') ?? null
  })

  if (flags.get('json') === 'true') {
    process.stdout.write(`${JSON.stringify(scorecard, null, 2)}\n`)
  } else {
    const gates = scorecard.validity?.gates ?? {}
    const gateSummary = ['V1', 'V2', 'V3', 'V4']
      .map((gate) => `${gate}=${gates[gate]?.status ?? 'missing'}`)
      .join(' ')
    console.log(
      `Track B v2 run complete: ${tasks.length} task(s), ${scorecard.arms.length} arm(s), k=${scorecard.run.k}, validity=${String(scorecard.validity?.valid)} (${gateSummary}), unpublishable=${String(scorecard.unpublishable)}.`
    )
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
