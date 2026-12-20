// Track B trial plumbing shared by the stub and live runners: the content-addressed verifier of each
// task, and the deterministic stub trial that exercises the scorecard without calling an agent.
import { createHash } from 'node:crypto'
import path from 'node:path'
import { createSeededRng } from '../fixtures/generate.mjs'
import { getArmDefinition, resolveBundleId } from './arms.mjs'
import { countHumanInterventions } from './dispatch-usage.mjs'
import { computeDirectoryChecksum, loadTaskSpec } from './schema-validation.mjs'

// The stand-in host and graders that score an orchestration-eval scenario: its verifier is their content.
export const EVAL_GRADING_DIRS = Object.freeze([
  'src/cli/bot-orchestration-eval',
  'src/cli/bot-automation-eval'
])
const evalGradingShas = new Map()

/** Content hash of the eval graders and stand-in host under `repoRoot`. */
export function computeEvalGradingSha(repoRoot) {
  const cached = evalGradingShas.get(repoRoot)
  if (cached) {
    return cached
  }
  const digest = createHash('sha256')
  for (const dir of EVAL_GRADING_DIRS) {
    const tree = computeDirectoryChecksum(path.join(repoRoot, dir)).treeSha256
    digest.update(`${dir}\0${tree}\n`)
  }
  const sha = digest.digest('hex')
  evalGradingShas.set(repoRoot, sha)
  return sha
}

export function resolveTaskVerifierSha(step, benchRoot) {
  if (step.taskKind === 'kp-bench-task') {
    const spec = step.taskPath ? loadTaskSpec(path.resolve(benchRoot, step.taskPath)) : null
    if (!spec?.success?.verifierSha) {
      throw new Error(`Track B task ${step.taskId} has no pinned verifierSha in its task spec`)
    }
    return spec.success.verifierSha
  }
  if (step.taskKind === 'orchestration-eval') {
    return computeEvalGradingSha(path.resolve(benchRoot, '..', '..'))
  }
  throw new Error(`Track B task ${step.taskId} has unsupported kind "${String(step.taskKind)}"`)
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

// Bundle arms reuse the legacy stub profile they replace; audit arms vary U by one factor.
const STUB_PROFILE_BY_BUNDLE = Object.freeze({
  U: 'frontier-native',
  C: 'full-current',
  H: 'hobbled-control'
})

function stubArmProfile(armId) {
  if (Object.hasOwn(STUB_ARM_PROFILES, armId)) {
    return STUB_ARM_PROFILES[armId]
  }
  const bundle = resolveBundleId(armId) ?? 'U'
  const base = bundle.startsWith('U+') ? 'U' : bundle
  return (
    STUB_ARM_PROFILES[STUB_PROFILE_BY_BUNDLE[base] ?? base] ?? STUB_ARM_PROFILES['frontier-native']
  )
}

/**
 * Execute a deterministic scripted stub trial emitting the per-dispatch usage shape and
 * end-state verdict metrics without calling external LLM APIs.
 */
export function runStubTrial({ step, seed, model, verifierSha }) {
  const rng = createSeededRng(
    `stub:${String(seed)}:${model}:${step.taskId}:${step.arm}:${step.trial}`
  )
  const profile = stubArmProfile(step.arm)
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
