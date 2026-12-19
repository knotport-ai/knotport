// The host's readings for the Live Resource Meter. Every read degrades to `?` instead of throwing,
// and a slow sampler never holds a brief or a check: it answers within a short budget or not at all.
import { harnessProfileKnobs, type HarnessPacing } from '../../../../shared/harness/harness-profile'
import {
  meterInputFromResources,
  renderMeterLine,
  UNKNOWN_METER_INPUT,
  type MeterInput
} from '../../../../shared/harness/meter'
import { selectStructuredAgentContextUsage } from '../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import type { ResourcesSnapshot } from '../../../../shared/orchestration/resources-snapshot'
import { ResourceTelemetryClient } from '../../../native-backend/resource-telemetry'
import { getCanonicalUserDataPath } from '../../../persistence/loading-store/user-data-path'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readResourcesSnapshot } from '../scheduler/resources-snapshot'
import type { PoolRuntime } from '../scheduler/pool-resources'
import { readDispatchTokenUsage } from '../db/token-usage/dispatch-token-usage-read'
import { exposeUtcTimestamp } from '../db/utc-timestamp'
import { MAX_ACTIVE_WORKERS_DEFAULT } from '../../rpc/methods/orchestration/worker/start/admission/worker-breadth-limit'
import type { RpcContext } from '../../rpc/core'

/** A sampler slower than this reads as the fallback sample. */
export const METER_TELEMETRY_TIMEOUT_MS = 750
/** A sample older than this is refreshed in the background. */
export const METER_RESOURCES_TTL_MS = 10_000
/** A sample older than this is not shown at all. */
export const METER_RESOURCES_MAX_AGE_MS = 5 * 60_000
const METER_SESSION_READ_TIMEOUT_MS = 500

type HostReadings = Pick<MeterInput, 'providers' | 'failoverFrom' | 'host' | 'slots'>
export type MeterReadings = Omit<MeterInput, 'elapsedMs' | 'turn'>

/** Host resources are readable only on this computer, by its owner: the rule `knotport resources`
 *  follows. A paired device or a non-owner caller gets no meter, and neither does an agent session
 *  whose capability acts for a non-owner or is tainted, as with `knotport friction`. */
export function callerMayReadHostMeter(
  ctx: Pick<RpcContext, 'caller' | 'callerScope' | 'agentPrincipal'>
): boolean {
  const caller = ctx.caller
  const owner = ctx.callerScope === undefined || ctx.callerScope.kind === 'owner'
  const trusted = (principal: { actsFor: string; tainted?: boolean } | undefined) =>
    principal === undefined || (principal.actsFor === 'owner' && principal.tainted !== true)
  if (!owner || !trusted(ctx.agentPrincipal)) {
    return false
  }
  return (
    caller?.kind === 'desktop' ||
    caller?.kind === 'local-cli' ||
    (caller?.kind === 'agent-session' && trusted(caller))
  )
}

let latest: { at: number; snapshot: ResourcesSnapshot } | null = null
let sampling: Promise<void> | null = null
// One client, so a wedged sampler holds one socket however many meters wait on it.
let telemetryClient: ResourceTelemetryClient | null = null

function sampleHost(runtime: PoolRuntime, now: number): void {
  if (sampling) {
    return
  }
  try {
    const profile = getCanonicalUserDataPath()
    const client = (telemetryClient ??= new ResourceTelemetryClient(profile, profile))
    sampling = readResourcesSnapshot(runtime, {
      telemetry: () => client.snapshot(),
      workspace: profile,
      telemetryTimeoutMs: METER_TELEMETRY_TIMEOUT_MS
    })
      .then((snapshot) => {
        latest = { at: now, snapshot }
      })
      .catch(() => {})
      .finally(() => {
        sampling = null
      })
  } catch {
    sampling = null
  }
}

/** Accounts, power, memory and slots from the freshest settled host sample. A brief or a check
 *  never waits on the sampler: a stale sample is refreshed behind it, and none reads as `?`. */
export async function readHostMeterReadings(
  runtime: PoolRuntime,
  now: number = Date.now()
): Promise<HostReadings> {
  try {
    if (!latest || now - latest.at > METER_RESOURCES_TTL_MS || now < latest.at) {
      sampleHost(runtime, now)
    }
    const usable = latest && Math.abs(now - latest.at) <= METER_RESOURCES_MAX_AGE_MS
    return usable && latest ? meterInputFromResources(latest.snapshot, now) : unknownHost()
  } catch {
    return unknownHost()
  }
}

/** Settles the sample in flight, if any; tests and warm-up use it. */
export async function settleHostMeterSample(): Promise<void> {
  await sampling
}

function unknownHost(): HostReadings {
  const { providers, failoverFrom, host, slots } = UNKNOWN_METER_INPUT
  return { providers, failoverFrom, host, slots }
}

/** Tests start from an empty cache. */
export function resetHostMeterCache(): void {
  latest = null
  sampling = null
}

function within<T>(read: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([read.catch(() => fallback), late]).finally(() => clearTimeout(timer))
}

/** A structured session's context use as its journal last learned it; null for anything else. */
export async function readSessionMeterContext(
  sessionId: string | null | undefined
): Promise<MeterInput['context']> {
  const host = sessionId ? getStructuredAgentSessionHost() : null
  if (!host || !sessionId) {
    return null
  }
  const read = async (): Promise<MeterInput['context']> => {
    const usage = await (await host.journalReads(sessionId)).contextUsage()
    const context = selectStructuredAgentContextUsage([], usage)
    return context ? { percent: context.percentage, estimated: context.estimated } : null
  }
  return within(read(), METER_SESSION_READ_TIMEOUT_MS, null)
}

/** Everything but elapsed time and turn count, for a chat session outside any Run. */
export async function readSessionMeterReadings(
  runtime: PoolRuntime,
  sessionId: string,
  now: number = Date.now()
): Promise<MeterReadings> {
  const [host, context] = await Promise.all([
    readHostMeterReadings(runtime, now),
    readSessionMeterContext(sessionId)
  ])
  return { ...host, context, run: null }
}

function elapsedSince(timestamp: string | null | undefined, now: number): number | null {
  const at = timestamp ? Date.parse(exposeUtcTimestamp(timestamp) ?? timestamp) : Number.NaN
  return Number.isFinite(at) ? Math.max(0, now - at) : null
}

function runReading(runtime: PoolRuntime, runId: string): MeterInput['run'] {
  try {
    const active = runtime.getOrchestrationDb().countActiveDispatchesForRun(runId)
    return { active, max: MAX_ACTIVE_WORKERS_DEFAULT }
  } catch {
    return null
  }
}

/** The meter for a Dispatch: elapsed since it was made, its turns, its worker's context and Run.
 *  `briefing`: the line rides the brief, which starts the Dispatch's next turn. */
export async function readDispatchMeterLine(
  runtime: PoolRuntime,
  dispatchId: string,
  options: { briefing?: boolean; now?: number } = {}
): Promise<string> {
  const now = options.now ?? Date.now()
  try {
    const db = runtime.getOrchestrationDb()
    const dispatch = db.getDispatchContextById(dispatchId)
    if (!dispatch) {
      return renderMeterLine({ ...UNKNOWN_METER_INPUT, ...(await readHostMeterReadings(runtime)) })
    }
    const usage = readDispatchTokenUsage(db, dispatchId)
    // Claude reports once per turn; Codex reports thread totals, which do not count turns.
    const counted = usage ? usage.sources.every((source) => source === 'claude-structured') : true
    const done = usage?.reports ?? 0
    const turn = counted ? (options.briefing ? done + 1 : usage ? done : null) : null
    const tokensSpent = usage
      ? usage.input_tokens +
        usage.output_tokens +
        usage.cached_input_tokens +
        usage.cache_write_input_tokens
      : null
    const timeBudgetMs =
      dispatch.time_budget_ms !== null
        ? dispatch.time_budget_ms
        : dispatch.harness_profile
          ? harnessProfileKnobs(dispatch.harness_profile).defaultTimeBudgetMs
          : null
    const pacing: HarnessPacing | null =
      dispatch.pacing ??
      (dispatch.harness_profile
        ? harnessProfileKnobs(dispatch.harness_profile).defaultPacing
        : null)
    const [host, context] = await Promise.all([
      readHostMeterReadings(runtime, now),
      readSessionMeterContext(dispatch.assignee_knotport_session_id)
    ])
    return renderMeterLine({
      ...host,
      elapsedMs: elapsedSince(dispatch.created_at, now),
      timeBudgetMs,
      turn,
      context,
      tokenBudget: dispatch.token_budget,
      tokensSpent,
      pacing,
      run: runReading(runtime, dispatch.run_id)
    })
  } catch {
    return renderMeterLine(UNKNOWN_METER_INPUT)
  }
}

/** The meter for a Run's coordinator: elapsed since the Run began, and the Run's breadth. */
export async function readRunMeterLine(
  runtime: PoolRuntime,
  runId: string,
  sessionId: string | null | undefined,
  now: number = Date.now()
): Promise<string> {
  try {
    const run = runtime.getOrchestrationDb().getRun(runId)
    const [host, context] = await Promise.all([
      readHostMeterReadings(runtime, now),
      readSessionMeterContext(sessionId)
    ])
    return renderMeterLine({
      ...host,
      elapsedMs: elapsedSince(run?.created_at, now),
      turn: null,
      context,
      run: run ? runReading(runtime, runId) : null
    })
  } catch {
    return renderMeterLine(UNKNOWN_METER_INPUT)
  }
}

/** The meter with only the host's readings, for a caller outside any Run or Dispatch. */
export async function readHostMeterLine(
  runtime: PoolRuntime,
  sessionId: string | null | undefined,
  now: number = Date.now()
): Promise<string> {
  try {
    const [host, context] = await Promise.all([
      readHostMeterReadings(runtime, now),
      readSessionMeterContext(sessionId)
    ])
    return renderMeterLine({ ...UNKNOWN_METER_INPUT, ...host, context })
  } catch {
    return renderMeterLine(UNKNOWN_METER_INPUT)
  }
}
