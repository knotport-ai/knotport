import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { getArmDefinition } from './arms.mjs'
import { normalizeDispatchUsage } from './dispatch-usage.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const EVAL_SCENARIOS_DIR = path.join(REPO_ROOT, 'src', 'cli', 'bot-orchestration-eval')
const SCENARIO_ID_PATTERN = /\bid\s*:\s*['"]([a-z0-9-]+)['"]/g
const HELD_OUT_INLINE_PATTERN = /heldOut\s*:\s*true/

/**
 * Scan Knotport's bot-orchestration-eval scenario modules (pure Node, no TS
 * compilation required) to verify scenario IDs and heldOut markers.
 */
export function scanOrchestrationScenarioCatalog(evalDir = EVAL_SCENARIOS_DIR) {
  const catalog = new Map()
  if (!existsSync(evalDir)) {
    return catalog
  }
  const files = readdirSync(evalDir)
    .filter((name) => name.endsWith('-scenarios.ts'))
    .toSorted()

  for (const file of files) {
    const source = readFileSync(path.join(evalDir, file), 'utf8')
    const fileDefaultsHeldOut =
      /const\s+\w+\s*=\s*\{[^}]*heldOut\s*:\s*true/.test(source) && file.includes('connector')
    const matches = [...source.matchAll(SCENARIO_ID_PATTERN)]
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index]
      const scenarioId = match[1]
      const start = match.index ?? 0
      const end =
        index + 1 < matches.length ? (matches[index + 1].index ?? source.length) : source.length
      const slice = source.slice(start, Math.min(end, start + 260))
      const isHeldOut =
        HELD_OUT_INLINE_PATTERN.test(slice) ||
        (fileDefaultsHeldOut &&
          !/heldOut\s*:\s*false/.test(slice) &&
          !slice.includes('connector-shared-search'))
      catalog.set(scenarioId, {
        id: scenarioId,
        file,
        heldOut: isHeldOut
      })
    }
  }
  return catalog
}

/**
 * Build the invocation descriptor to execute a non-held-out orchestration eval
 * scenario through Knotport's existing stand-in eval host (`eval:bot-orchestration`).
 */
export function buildStandInEvalInvocation({
  scenarioId,
  armId,
  agent = 'claude',
  model = null,
  knotportCheckout = REPO_ROOT,
  outPath = null
}) {
  const arm = getArmDefinition(armId)
  const env = {
    KNOTPORT_BOT_EVAL_AGENT: agent,
    KNOTPORT_BOT_EVAL_ONLY: scenarioId,
    KNOTPORT_BOT_EVAL_RUNS: '1',
    KNOTPORT_BOT_EVAL_CONCURRENCY: '1',
    KNOTPORT_BOT_EVAL_KNOTPORT_CHECKOUT: knotportCheckout,
    KNOTPORT_HARNESS_PROFILE: arm.profile,
    KNOTPORT_BOT_EVAL_ARM: armId
  }
  if (model) {
    env.KNOTPORT_BOT_EVAL_MODEL = model
  }
  if (outPath) {
    env.KNOTPORT_BOT_EVAL_OUT = outPath
  }
  return {
    command: 'pnpm',
    args: ['run', 'eval:bot-orchestration'],
    env,
    arm
  }
}

/**
 * Query per-dispatch token usage via `knotport orchestration worker-show` or
 * `dispatch-show` and normalize into scorecard metrics.
 */
export function readDispatchUsageFromCli({
  knotportBin = 'knotport',
  dispatchId = null,
  taskId = null
}) {
  if (!dispatchId && !taskId) {
    throw new Error('Either dispatchId or taskId is required to query dispatch usage')
  }
  const args = dispatchId
    ? ['orchestration', 'worker-show', '--dispatch', dispatchId, '--json']
    : ['orchestration', 'dispatch-show', '--task', taskId, '--json']
  const stdout = execFileSync(knotportBin, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000
  })
  const payload = JSON.parse(stdout)
  return {
    raw: payload,
    usage: normalizeDispatchUsage(payload.usage)
  }
}
