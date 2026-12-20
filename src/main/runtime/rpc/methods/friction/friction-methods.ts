import {
  decodeFrictionCursor,
  formatInvalidFrictionSinceMessage,
  parseFrictionSince,
  type FrictionListResult,
  type FrictionReportResult
} from '../../../../../shared/harness/friction-report'
import { isHarnessProfile } from '../../../../../shared/harness/harness-profile'
import {
  FrictionListParams,
  FrictionReportParams
} from '../../../../../shared/rpc-contract/friction-params'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import {
  listFrictionReports,
  recordFrictionReport
} from '../../../orchestration/db/friction/friction-report-store'
import type { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import { isTauriLocalDesktopWindow } from '../../callers/tauri-local-desktop-caller'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { requiringKnotportdFeature } from '../../startup/knotportd-readiness'

function forbiddenFrictionCaller(reason: string): OrchestrationError {
  return new OrchestrationError('forbidden', reason, { effectsApplied: false })
}

/** Friction telemetry is strictly local to this host and owner; never expose to remote peers,
 *  paired devices, mobile clients, shared-agent teammates, plugins, or tainted/non-owner sessions. */
export function assertLocalFrictionCaller(
  ctx: Pick<
    RpcContext,
    | 'caller'
    | 'callerScope'
    | 'pairedDeviceId'
    | 'orchestrationCaller'
    | 'plugin'
    | 'agentBrokerChannel'
    | 'agentPrincipal'
  >
): void {
  if (ctx.orchestrationCaller?.kind === 'peer') {
    throw forbiddenFrictionCaller(
      'Friction reports are local-only and unavailable to peer servers.'
    )
  }
  if (ctx.plugin !== undefined) {
    throw forbiddenFrictionCaller('Friction reports are not available to plugins.')
  }
  const localDesktopWindow = isTauriLocalDesktopWindow(ctx.callerScope)
  if (ctx.callerScope !== undefined && ctx.callerScope.kind !== 'owner' && !localDesktopWindow) {
    throw forbiddenFrictionCaller(
      'Friction reports are local-only and require the local owner host.'
    )
  }
  if (
    (ctx.pairedDeviceId !== undefined || ctx.caller?.kind === 'paired-device') &&
    !localDesktopWindow
  ) {
    throw forbiddenFrictionCaller(
      'Friction reports are local-only and unavailable to paired remote devices.'
    )
  }
  const isAgentSession = ctx.agentBrokerChannel === true || ctx.caller?.kind === 'agent-session'
  if (isAgentSession) {
    if (!ctx.agentPrincipal) {
      throw forbiddenFrictionCaller(
        'Friction reports require a verified local owner session capability.'
      )
    }
    if (ctx.agentPrincipal.actsFor !== 'owner' || ctx.agentPrincipal.tainted === true) {
      throw forbiddenFrictionCaller(
        'Friction reports are only available to trusted local owner sessions.'
      )
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readAgentFromStartOptions(raw: string | undefined): string | null {
  if (!raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return null
    }
    const launch = isRecord(parsed.launch) ? parsed.launch : undefined
    const effective = launch && isRecord(launch.effective) ? launch.effective : undefined
    for (const candidate of [effective?.agent, parsed.admissionAgent, parsed.agent]) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim()
      }
    }
    return null
  } catch {
    return null
  }
}

type ResolvedFrictionMetadata = {
  taskId: string | null
  dispatchId: string | null
  agent: string | null
  harnessProfile: string | null
}

/** Best-effort metadata enrichment from the active dispatch; never throws or blocks reporting. */
function resolveFrictionMetadata(
  db: OrchestrationDb,
  params: {
    taskId?: string
    dispatchId?: string
    agent?: string
    harnessProfile?: string
  },
  ctx: Pick<RpcContext, 'orchestrationCaller' | 'agentPrincipal'>
): ResolvedFrictionMetadata {
  let dispatchId = params.dispatchId?.trim() || null
  let taskId = params.taskId?.trim() || null
  let agent = params.agent?.trim() || null
  let harnessProfile =
    params.harnessProfile && isHarnessProfile(params.harnessProfile.trim())
      ? params.harnessProfile.trim()
      : null

  try {
    let dispatch = dispatchId ? db.getDispatchContextById(dispatchId) : undefined
    if (!dispatch && !dispatchId) {
      const callerAddress =
        ctx.orchestrationCaller && ctx.orchestrationCaller.kind !== 'peer'
          ? ctx.orchestrationCaller.address
          : (sessionCallerOf(ctx.orchestrationCaller)?.sessionId ?? ctx.agentPrincipal?.sessionId)
      if (callerAddress) {
        dispatch = db.getActiveDispatchForIdentity(callerAddress)
        if (dispatch) {
          dispatchId = dispatch.id
        }
      }
    }
    if (dispatch) {
      taskId ??= dispatch.task_id
      if (
        !harnessProfile &&
        dispatch.harness_profile &&
        isHarnessProfile(dispatch.harness_profile)
      ) {
        harnessProfile = dispatch.harness_profile
      }
      if (!agent) {
        const worker = db.getWorkerDispatch(dispatch.id)
        agent = readAgentFromStartOptions(worker?.start_options)
      }
    }
  } catch {
    // Optional metadata lookup must never block or fail a friction report.
  }

  return { taskId, dispatchId, agent, harnessProfile }
}

export const FRICTION_METHODS = requiringKnotportdFeature('orchestration', [
  defineMethod({
    name: 'friction.report',
    permission: 'workspace',
    share: 'not-shared',
    params: FrictionReportParams,
    handler: (params, ctx): FrictionReportResult => {
      assertLocalFrictionCaller(ctx)
      const db = ctx.runtime.getOrchestrationDb()
      const metadata = resolveFrictionMetadata(db, params, ctx)
      const report = recordFrictionReport(db, {
        // The raw label wins: an older CLI sends only a canonical kind, a newer one both.
        kind: params.kindRaw ?? params.kind,
        severity: params.severity,
        whereRef: params.where,
        note: params.note,
        taskId: metadata.taskId,
        dispatchId: metadata.dispatchId,
        agent: metadata.agent,
        harnessProfile: metadata.harnessProfile
      })
      return { report }
    }
  }),
  defineMethod({
    name: 'friction.list',
    permission: 'workspace',
    share: 'not-shared',
    params: FrictionListParams,
    handler: (params, ctx): FrictionListResult => {
      assertLocalFrictionCaller(ctx)
      const sinceIso = params.since !== undefined ? parseFrictionSince(params.since) : undefined
      if (params.since !== undefined && sinceIso === null) {
        throw new InvalidArgumentError(formatInvalidFrictionSinceMessage(params.since))
      }
      const cursor = params.cursor !== undefined ? decodeFrictionCursor(params.cursor) : undefined
      if (params.cursor !== undefined && cursor === null) {
        throw new InvalidArgumentError(`Invalid --cursor "${params.cursor}".`)
      }
      const db = ctx.runtime.getOrchestrationDb()
      return listFrictionReports(db, {
        sinceIso: sinceIso ?? undefined,
        kind: params.kind,
        limit: params.limit,
        cursor: cursor ?? undefined
      })
    }
  })
])
