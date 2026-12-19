import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildCounterbalancedSchedule } from '../../../config/scripts/performance/measurement/counterbalanced-benchmark-schedule.mjs'
import { createSeededRng } from '../fixtures/generate.mjs'
import { ARM_IDS, buildScorecardArmEntry, getArmDefinition } from './arms.mjs'
import { countHumanInterventions } from './dispatch-usage.mjs'
import {
  buildStandInEvalInvocation,
  scanOrchestrationScenarioCatalog
} from './eval-host-bridge.mjs'
import { createSchemaValidators, formatAjvErrors, loadTaskSpec } from './schema-validation.mjs'
import { aggregateScorecard, loadPriceTable, renderScorecardMarkdown } from './scorecard.mjs'

const DEFAULT_BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const DEFAULT_MANIFEST_PATH = path.join(DEFAULT_BENCH_ROOT, 'tasks', 'B', 'ablation-smoke.yaml')

function shuffleWithRng(items, rng) {
  const copy = [...items]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1))
    const saved = copy[index]
    copy[index] = copy[swapIndex]
    copy[swapIndex] = saved
  }
  return copy
}

/**
 * Build a deterministic counterbalanced arm execution schedule for Track B.
 * Uses Knotport's `buildCounterbalancedSchedule` for 2-arm blocks and a seeded
 * Latin-square rotation for 3+ arms so ordering bias cancels out across trials.
 */
export function buildSeededArmSchedule({ tasks, arms, k = 3, seed = '42', model = 'default' }) {
  if (!Array.isArray(arms) || arms.length === 0) {
    throw new Error('Track B requires at least one harness arm')
  }
  if (!Number.isInteger(k) || k < 1) {
    throw new Error(`Invalid trial count k=${String(k)}`)
  }

  const schedule = []
  const seedPrefix = `${String(seed)}:${String(model)}`

  for (let taskIndex = 0; taskIndex < tasks.length; taskIndex += 1) {
    const task = tasks[taskIndex]
    const rng = createSeededRng(`${seedPrefix}:${task.id}`)
    const baseOrder = shuffleWithRng(arms, rng)

    let trialOrders
    if (baseOrder.length === 1) {
      trialOrders = Array.from({ length: k }, () => [baseOrder[0]])
    } else if (baseOrder.length === 2) {
      const evenPairs = k % 2 === 0 ? k : k + 1
      trialOrders = buildCounterbalancedSchedule(evenPairs, baseOrder[0], baseOrder[1]).slice(0, k)
    } else {
      const startOffset = Math.floor(rng() * baseOrder.length)
      trialOrders = Array.from({ length: k }, (_, trialIndex) => {
        const shift = (startOffset + trialIndex) % baseOrder.length
        const rotated = [...baseOrder.slice(shift), ...baseOrder.slice(0, shift)]
        return trialIndex % 2 === 1 ? rotated.toReversed() : rotated
      })
    }

    for (let trialIndex = 0; trialIndex < k; trialIndex += 1) {
      for (const armId of trialOrders[trialIndex]) {
        schedule.push({
          step: schedule.length + 1,
          taskId: task.id,
          track: task.track ?? 'B',
          taskKind: task.kind,
          scenarioId: task.scenarioId ?? null,
          taskPath: task.taskPath ?? null,
          arm: armId,
          trial: trialIndex + 1
        })
      }
    }
  }

  return schedule
}

/**
 * Load and validate a Track B ablation manifest, enforcing held-out exclusion.
 */
export function loadAblationManifest(
  manifestPath = DEFAULT_MANIFEST_PATH,
  { benchRoot = DEFAULT_BENCH_ROOT } = {}
) {
  const resolved = path.resolve(manifestPath)
  const manifest = loadTaskSpec(resolved)
  const validators = createSchemaValidators(path.join(benchRoot, 'schema'))
  if (!validators.validateAblationManifest(manifest)) {
    const details = formatAjvErrors(validators.validateAblationManifest.errors).join('; ')
    throw new Error(`Invalid Track B manifest ${resolved}: ${details}`)
  }

  const catalog = scanOrchestrationScenarioCatalog()
  const filteredTasks = []
  for (const task of manifest.tasks) {
    const scenario = task.kind === 'orchestration-eval' ? catalog.get(task.scenarioId) : null
    const isHeldOut = task.heldOut === true || scenario?.heldOut === true
    if (manifest.excludeHeldOut && isHeldOut) {
      throw new Error(
        `Track B manifest "${manifest.id}" includes heldOut scenario "${task.scenarioId ?? task.id}" while excludeHeldOut is true`
      )
    }
    filteredTasks.push(task)
  }

  return {
    ...manifest,
    tasks: filteredTasks
  }
}

function resolveTaskVerifierSha(step, benchRoot) {
  if (step.taskKind === 'kp-bench-task' && step.taskPath) {
    const spec = loadTaskSpec(path.resolve(benchRoot, step.taskPath))
    if (spec?.success?.verifierSha) {
      return spec.success.verifierSha
    }
  }
  return createHash('sha256')
    .update(`kp-bench:track-b:${step.taskId}:${step.scenarioId ?? step.taskPath ?? ''}`)
    .digest('hex')
}

const STUB_ARM_PROFILES = Object.freeze({
  'full-current': {
    passBias: 0.88,
    inputBase: 14_000,
    outputBase: 2_600,
    cachedBase: 18_000,
    cacheWriteBase: 2_200,
    wallBaseMs: 4_800,
    workers: 2,
    maxDepth: 2,
    askBias: 0.35
  },
  'frontier-native': {
    passBias: 0.94,
    inputBase: 8_200,
    outputBase: 1_900,
    cachedBase: 16_000,
    cacheWriteBase: 1_000,
    wallBaseMs: 3_100,
    workers: 1,
    maxDepth: 1,
    askBias: 0.1
  },
  guided: {
    passBias: 0.9,
    inputBase: 11_500,
    outputBase: 2_200,
    cachedBase: 17_000,
    cacheWriteBase: 1_600,
    wallBaseMs: 3_900,
    workers: 2,
    maxDepth: 2,
    askBias: 0.2
  },
  'hobbled-control': {
    passBias: 0.72,
    inputBase: 21_000,
    outputBase: 4_100,
    cachedBase: 11_000,
    cacheWriteBase: 4_000,
    wallBaseMs: 6_800,
    workers: 3,
    maxDepth: 3,
    askBias: 0.55
  },
  bare: {
    passBias: 0.68,
    inputBase: 9_800,
    outputBase: 2_300,
    cachedBase: 0,
    cacheWriteBase: 0,
    wallBaseMs: 3_600,
    workers: 0,
    maxDepth: 0,
    askBias: 0.05,
    unreportedFields: ['cached', 'cache_write']
  }
})

/**
 * Execute a deterministic scripted stub trial emitting the per-dispatch usage shape and
 * end-state verdict metrics without calling external LLM APIs.
 */
export function runStubTrial({ step, seed, model, verifierSha }) {
  const rng = createSeededRng(
    `stub:${String(seed)}:${model}:${step.taskId}:${step.arm}:${step.trial}`
  )
  const profile = STUB_ARM_PROFILES[step.arm] ?? STUB_ARM_PROFILES['frontier-native']
  const armDef = getArmDefinition(step.arm)
  const jitter = 0.85 + rng() * 0.3
  const pass = rng() < profile.passBias
  const asks = rng() < profile.askBias ? 1 : 0
  const escalations = pass ? 0 : 1
  const mail = { ask: asks, escalation: escalations, decision_gate: 0 }

  const unreportedFields = [...(profile.unreportedFields ?? [])]
  const usage = {
    input: Math.round(profile.inputBase * jitter),
    output: Math.round(profile.outputBase * jitter),
    cached: unreportedFields.includes('cached') ? null : Math.round(profile.cachedBase * jitter),
    cache_write: unreportedFields.includes('cache_write')
      ? null
      : Math.round(profile.cacheWriteBase * jitter),
    reports: 1,
    sources: ['stub-agent'],
    unreported_fields: unreportedFields,
    updated_at: '2026-12-18T00:00:00.000Z',
    sessions: 1
  }

  return {
    taskId: step.taskId,
    track: step.track,
    arm: step.arm,
    model,
    verifierSha,
    pass,
    durationMs: Math.round(profile.wallBaseMs * jitter),
    usage,
    humanTurns: countHumanInterventions(mail, 0),
    shape: {
      workers: profile.workers,
      maxDepth: Math.min(profile.maxDepth, armDef.defaultNestedDepth),
      isolation: profile.workers > 0 ? ['filesystem'] : [],
      mail
    }
  }
}

/**
 * Execute a Track B ablation run and emit a validated scorecard + Markdown twin.
 */
export function runTrackB({
  benchRoot = DEFAULT_BENCH_ROOT,
  manifestPath = DEFAULT_MANIFEST_PATH,
  arms = null,
  model = 'claude-opus-5-5',
  agent = 'claude',
  agentVersion = null,
  k = null,
  seed = '42',
  stub = false,
  outDir = null,
  benchSha = null,
  harnessSha = null
} = {}) {
  const manifest = loadAblationManifest(manifestPath, { benchRoot })
  const selectedArms = (arms && arms.length > 0 ? arms : manifest.defaultArms).map((armId) => {
    getArmDefinition(armId)
    return armId
  })
  const trialCount = k ?? manifest.defaultK ?? 3
  const schedule = buildSeededArmSchedule({
    tasks: manifest.tasks,
    arms: selectedArms,
    k: trialCount,
    seed: String(seed),
    model
  })

  const verdicts = []
  for (const step of schedule) {
    const verifierSha = resolveTaskVerifierSha(step, benchRoot)
    if (stub) {
      verdicts.push(runStubTrial({ step, seed: String(seed), model, verifierSha }))
      continue
    }
    const invocation =
      step.taskKind === 'orchestration-eval'
        ? buildStandInEvalInvocation({
            scenarioId: step.scenarioId,
            armId: step.arm,
            agent,
            model
          })
        : null
    throw new Error(
      `Live Track B execution requires --stub in offline/CI runs or a live agent harness (${invocation ? invocation.command : step.taskPath})`
    )
  }

  const priceTable = loadPriceTable(path.join(benchRoot, 'runner', 'prices.jsonc'))
  const scorecardArms = selectedArms.map((armId) =>
    buildScorecardArmEntry({
      id: armId,
      model,
      agent,
      agentVersion: agentVersion ?? (stub ? 'stub-1.0.0' : null),
      harnessSha
    })
  )

  const scorecard = aggregateScorecard({
    benchSha,
    harnessSha,
    priceTable,
    run: {
      k: trialCount,
      seed: String(seed),
      stubRun: stub,
      finishedAt: new Date().toISOString()
    },
    arms: scorecardArms,
    verdicts,
    notes: [
      `Track B ablation manifest: ${manifest.id} (${manifest.tasks.length} tasks, excludeHeldOut=${String(manifest.excludeHeldOut)}).`,
      ...(stub ? ['Dry-run executed with deterministic --stub agent (not publishable).'] : [])
    ]
  })

  const validators = createSchemaValidators(path.join(benchRoot, 'schema'))
  if (!validators.validateScorecard(scorecard)) {
    const details = formatAjvErrors(validators.validateScorecard.errors).join('; ')
    throw new Error(`Track B generated invalid scorecard: ${details}`)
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
      `${JSON.stringify({ seed: String(seed), model, arms: selectedArms, k: trialCount, schedule }, null, 2)}\n`,
      'utf8'
    )
  }

  return { manifest, schedule, scorecard, markdown }
}

export function parseArmList(rawArms) {
  if (!rawArms) {
    return null
  }
  const parsed = rawArms
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  for (const armId of parsed) {
    if (!ARM_IDS.includes(armId)) {
      throw new Error(`Unknown arm "${armId}". Expected one of: ${ARM_IDS.join(', ')}`)
    }
  }
  return parsed
}

/**
 * Parse `--targets` entries formatted as `agent:model` (comma-separated).
 */
export function parseTargetList(rawTargets) {
  if (!rawTargets) {
    return null
  }
  const targets = rawTargets
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf(':')
      if (separator <= 0 || separator === entry.length - 1) {
        throw new Error(
          `Invalid --targets entry "${entry}". Expected "<agent>:<model>" (e.g. "claude:claude-opus-5-5").`
        )
      }
      return {
        agent: entry.slice(0, separator).trim(),
        model: entry.slice(separator + 1).trim()
      }
    })
  if (targets.length === 0) {
    throw new Error('Track B --targets requires at least one <agent>:<model> target')
  }
  return targets
}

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

function runBridgeProcess({ repoRoot, planPath, resultPath }) {
  const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx')
  const bridgePath = path.join(
    repoRoot,
    'src',
    'cli',
    'bot-orchestration-eval',
    'bot-orchestration-eval-track-b-bridge.ts'
  )
  return new Promise((resolve, reject) => {
    const child = spawn(tsxBin, [bridgePath, '--plan', planPath, '--out', resultPath], {
      cwd: repoRoot,
      env: { ...process.env },
      stdio: ['ignore', 'inherit', 'inherit']
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`Track B live bridge exited with code ${String(code)}`))
      }
    })
  })
}

/**
 * Assemble and Ajv-validate a Track B scorecard from real live bridge verdicts.
 */
export function assembleTrackBScorecard({
  benchRoot = DEFAULT_BENCH_ROOT,
  manifest,
  runnableTasks,
  selectedArms,
  targets,
  trialCount,
  seed,
  concurrency = 2,
  startedAt,
  finishedAt = null,
  agentVersions = {},
  bridgeVerdicts = [],
  benchSha = null,
  harnessSha = null
}) {
  const repoRoot = path.resolve(benchRoot, '..', '..')
  const resolvedBenchSha = benchSha ?? resolveGitHeadSha(repoRoot)
  const resolvedHarnessSha = harnessSha ?? resolvedBenchSha
  const priceTable = loadPriceTable(path.join(benchRoot, 'runner', 'prices.jsonc'))
  const multiModel = targets.length > 1

  const scorecardArms = targets.flatMap((target) =>
    selectedArms.map((armId) =>
      buildScorecardArmEntry({
        id: armId,
        model: target.model,
        agent: target.agent,
        agentVersion: agentVersions?.[target.agent] ?? null,
        harnessSha: resolvedHarnessSha
      })
    )
  )

  const verdicts = bridgeVerdicts.map((entry) => ({
    taskId: entry.taskId,
    track: entry.track,
    arm: multiModel ? `${entry.arm}@${entry.model}` : entry.arm,
    model: entry.model,
    verifierSha: entry.verifierSha,
    pass: entry.pass,
    durationMs: entry.durationMs,
    usage: entry.usage,
    humanTurns: entry.humanTurns,
    retries: entry.retries,
    escalations: entry.escalations,
    shape: entry.shape
  }))

  const infraErrors = bridgeVerdicts.filter((entry) => entry.infrastructure).length
  const scorecard = aggregateScorecard({
    benchSha: resolvedBenchSha,
    harnessSha: resolvedHarnessSha,
    priceTable,
    run: {
      startedAt: startedAt ?? new Date().toISOString(),
      finishedAt: finishedAt ?? new Date().toISOString(),
      k: trialCount,
      seed: String(seed),
      stubRun: false
    },
    arms: scorecardArms,
    verdicts,
    notes: [
      `Live Track B ablation manifest: ${manifest.id} (${runnableTasks.length} non-held-out orchestration-eval tasks, excludeHeldOut=${String(manifest.excludeHeldOut)}).`,
      `Models evaluated: ${targets.map((t) => `${t.agent}:${t.model}`).join(', ')} (k=${trialCount}, seed=${String(seed)}, concurrency=${Math.max(1, Math.min(8, concurrency))}).`,
      `USD costs normalized from runner/prices.jsonc (${priceTable.effectiveDate}); provider-reported Claude costs and raw per-trial transcripts are archived alongside this scorecard.`,
      ...(infraErrors > 0
        ? [`Infrastructure failures recorded honestly without exclusion: ${infraErrors} trial(s).`]
        : [])
    ]
  })

  const validators = createSchemaValidators(path.join(benchRoot, 'schema'))
  if (!validators.validateScorecard(scorecard)) {
    const details = formatAjvErrors(validators.validateScorecard.errors).join('; ')
    throw new Error(`Track B live run generated invalid scorecard: ${details}`)
  }

  const markdown = renderScorecardMarkdown(scorecard)
  return { scorecard, markdown }
}

/**
 * Live trials call paid model CLIs. Unit tests (Vitest sets VITEST) never may, whatever the
 * caller passes; CI reaches this only through an explicit `run.mjs --track B --live`.
 */
export function assertLiveTrackBAllowed(env = process.env) {
  if (env.VITEST) {
    throw new Error(
      'Refusing live Track B execution under Vitest: live trials call paid model CLIs. Use --stub in tests.'
    )
  }
}

/**
 * Execute a live Track B ablation matrix against real agent CLIs using Knotport's
 * stand-in orchestration eval host, real rendered arm preambles, immutable graders,
 * and counterbalanced scheduling.
 */
export async function runTrackBLive({
  benchRoot = DEFAULT_BENCH_ROOT,
  manifestPath = DEFAULT_MANIFEST_PATH,
  arms = null,
  targets = null,
  model = 'claude-opus-5-5',
  agent = 'claude',
  taskIds = null,
  k = null,
  seed = '42',
  concurrency = 2,
  timeoutMs = 240_000,
  resume = false,
  outDir = null,
  benchSha = null,
  harnessSha = null
} = {}) {
  assertLiveTrackBAllowed()
  const repoRoot = path.resolve(benchRoot, '..', '..')
  const manifest = loadAblationManifest(manifestPath, { benchRoot })
  const selectedArms = (arms && arms.length > 0 ? arms : manifest.defaultArms).map((armId) => {
    getArmDefinition(armId)
    return armId
  })
  const effectiveTargets =
    Array.isArray(targets) && targets.length > 0 ? targets : [{ agent, model }]
  const trialCount = k ?? manifest.defaultK ?? 3
  const taskFilter = Array.isArray(taskIds) && taskIds.length > 0 ? new Set(taskIds) : null
  const runnableTasks = manifest.tasks.filter((task) => {
    if (task.kind !== 'orchestration-eval') {
      return false
    }
    return taskFilter ? taskFilter.has(task.id) || taskFilter.has(task.scenarioId) : true
  })
  if (runnableTasks.length === 0) {
    throw new Error('No runnable orchestration-eval tasks matched Track B live selection')
  }

  const startedAt = new Date().toISOString()
  const plannedTrials = []
  for (const target of effectiveTargets) {
    const modelSchedule = buildSeededArmSchedule({
      tasks: runnableTasks,
      arms: selectedArms,
      k: trialCount,
      seed: String(seed),
      model: target.model
    })
    for (const step of modelSchedule) {
      plannedTrials.push({
        step: plannedTrials.length + 1,
        taskId: step.taskId,
        track: step.track,
        scenarioId: step.scenarioId,
        arm: step.arm,
        agent: target.agent,
        model: target.model,
        trial: step.trial,
        verifierSha: resolveTaskVerifierSha(step, benchRoot)
      })
    }
  }

  const resolvedOut = outDir ? path.resolve(outDir) : null
  if (resolvedOut) {
    mkdirSync(resolvedOut, { recursive: true })
  }
  const scratchDir = mkdtempSync(path.join(os.tmpdir(), 'kp-track-b-live-'))
  const planPath = path.join(scratchDir, 'plan.json')
  const resultPath = path.join(scratchDir, 'bridge-result.json')

  let bridgeOutput
  try {
    writeFileSync(
      planPath,
      `${JSON.stringify(
        {
          knotportCheckout: repoRoot,
          concurrency: Math.max(1, Math.min(8, concurrency)),
          timeoutMs,
          maxInfraRetries: 2,
          resume,
          transcriptDir: resolvedOut ? path.join(resolvedOut, 'transcripts') : null,
          checkpointPath: resolvedOut ? path.join(resolvedOut, 'trials.jsonl') : null,
          trials: plannedTrials
        },
        null,
        2
      )}\n`,
      'utf8'
    )
    await runBridgeProcess({ repoRoot, planPath, resultPath })
    bridgeOutput = JSON.parse(readFileSync(resultPath, 'utf8'))
  } finally {
    rmSync(scratchDir, { recursive: true, force: true })
  }

  const { scorecard, markdown } = assembleTrackBScorecard({
    benchRoot,
    manifest,
    runnableTasks,
    selectedArms,
    targets: effectiveTargets,
    trialCount,
    seed,
    concurrency,
    startedAt,
    finishedAt: bridgeOutput.finishedAt ?? new Date().toISOString(),
    agentVersions: bridgeOutput.agentVersions ?? {},
    bridgeVerdicts: bridgeOutput.verdicts,
    benchSha,
    harnessSha
  })

  if (resolvedOut) {
    writeFileSync(
      path.join(resolvedOut, 'scorecard.json'),
      `${JSON.stringify(scorecard, null, 2)}\n`,
      'utf8'
    )
    writeFileSync(path.join(resolvedOut, 'scorecard.md'), markdown, 'utf8')
    writeFileSync(
      path.join(resolvedOut, 'schedule.json'),
      `${JSON.stringify({ seed: String(seed), targets: effectiveTargets, arms: selectedArms, k: trialCount, schedule: plannedTrials }, null, 2)}\n`,
      'utf8'
    )
    writeFileSync(
      path.join(resolvedOut, 'trials.json'),
      `${JSON.stringify(bridgeOutput, null, 2)}\n`,
      'utf8'
    )
  }

  return { manifest, schedule: plannedTrials, scorecard, markdown, raw: bridgeOutput }
}
