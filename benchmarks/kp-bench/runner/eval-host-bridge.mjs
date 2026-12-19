import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { getArmDefinition } from './arms.mjs'
import { normalizeDispatchUsage } from './dispatch-usage.mjs'

export { scanOrchestrationScenarioCatalog } from './eval-scenario-catalog.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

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
