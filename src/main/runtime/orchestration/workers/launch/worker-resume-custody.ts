import { isDeepStrictEqual } from 'node:util'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { SleepingAgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { agentProviderSessionsEqual } from '../../../../../shared/agent-session/lifecycle/resume/agent-provider-session-equality'
import { ordinaryOwnerBuild } from '../../../../security/ordinary-owner-authority'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { effectiveChatPermission } from '../../../rpc/methods/orchestration/worker/start/worker-chat-permission'
import {
  readWorkerResumeSession,
  type WorkerResumeSession
} from '../../db/dispatch-context/worker-follow-up-lineage'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { readOpenWorkerRestart } from '../../db/worker-dispatch/worker-restart-resume'
import { OrchestrationError } from '../../orchestration-error'
import { localTerminalCreator, ownerTerminalDispatch } from './worker-owner-access'
import { workerRecipe, workerResumeRecipe } from './worker-resume-recipe'

export type WorkerPane = { paneKey: string; processIncarnation: string }

export function sameWorkerPane(expected: WorkerPane, actual: WorkerPane | null): boolean {
  return (
    expected.paneKey === actual?.paneKey &&
    expected.processIncarnation === actual.processIncarnation
  )
}

export type WorkerCustody = {
  db: OrchestrationDb
  dispatchId: string
  session: WorkerResumeSession
  /** A closed transcript must still belong to the same settled assignment at handover. */
  settlement?: { creator: string | null; revokedAt: string | null }
} & (
  | { kind: 'restart'; signal: AbortSignal }
  | { kind: 'manual' }
  | { kind: 'follow-up'; ownerId: string; exitedIncarnation?: string }
)

function unavailable(): never {
  throw new OrchestrationError(
    'worker_not_restartable',
    'The worker permission or custody cannot be verified. Start a fresh worker.'
  )
}

// In-place hooks may already have published the resumed launch (for example, a saved
// thread in place of its original Full flags). A changed conversation or policy still fails.
function matchesCapture(
  current: WorkerResumeSession | null,
  session: WorkerResumeSession,
  recipe: NonNullable<ReturnType<typeof workerResumeRecipe>>
) {
  return (
    isDeepStrictEqual(current, session) ||
    (!!current &&
      current.captureHostId === session.captureHostId &&
      current.agent === session.agent &&
      agentProviderSessionsEqual(session.agent, current.providerSession, session.providerSession) &&
      isDeepStrictEqual(workerResumeRecipe(current), recipe))
  )
}

/** One check before the compiler runs and one at the actual pane binding, after any awaits. */
export function workerResume(
  custody: WorkerCustody,
  worktreeId: string,
  record?: SleepingAgentSessionRecord
) {
  const { db, dispatchId, session, kind } = custody
  const open = kind === 'restart' ? readOpenWorkerRestart(db, dispatchId) : null
  if (kind === 'restart' && (!open || custody.signal.aborted)) {
    unavailable()
  }
  const dispatch = open?.dispatch ?? db.getDispatchContextById(dispatchId)
  const ownerId = kind === 'follow-up' ? custody.ownerId : dispatchId
  const resource = open?.resource ?? db.getWorkerTerminalResourceByOwner(ownerId)
  const origin = kind === 'follow-up' ? db.getDispatchContextById(ownerId) : dispatch
  const recipe = workerResumeRecipe(session)
  if (
    !dispatch ||
    !origin ||
    (custody.settlement &&
      (origin.creator_knotport_session_id !== custody.settlement.creator ||
        origin.capability_revoked_at !== custody.settlement.revokedAt)) ||
    !resource ||
    resource.worktree_id !== worktreeId ||
    !recipe ||
    session.captureHostId !== LOCAL_EXECUTION_HOST_ID ||
    !ordinaryOwnerBuild() ||
    !(open
      ? localTerminalCreator(dispatch.creator_knotport_session_id)
      : ownerTerminalDispatch(db, dispatch, kind === 'manual' ? 'transcript' : 'active')) ||
    !matchesCapture(readWorkerResumeSession(resource), session, recipe) ||
    (!open &&
      resource.ownership_state !== 'released' &&
      resource.release_state !== 'released' &&
      !(
        kind === 'follow-up' &&
        resource.ownership_state === 'owned' &&
        (resource.release_state === 'retained' || resource.release_state === 'not_requested') &&
        custody.exitedIncarnation &&
        custody.exitedIncarnation === resource.process_incarnation
      )) ||
    (kind === 'follow-up' &&
      (dispatch.follow_up_of_dispatch_id !== ownerId ||
        dispatch.status !== 'pending' ||
        !ownerTerminalDispatch(db, origin, 'transcript')))
  ) {
    unavailable()
  }
  if (recipe.workerPermission !== 'ask') {
    for (const parent of new Set([
      dispatch.creator_knotport_session_id,
      origin.creator_knotport_session_id
    ])) {
      if (parent && effectiveChatPermission(parent)?.mode !== 'full-access') {
        unavailable()
      }
    }
  }
  if (
    record &&
    (record.connectionId ||
      record.agent !== session.agent ||
      !agentProviderSessionsEqual(session.agent, record.providerSession, session.providerSession) ||
      (record.providerSession.permissionMode &&
        record.providerSession.permissionMode !== session.providerSession.permissionMode) ||
      (record.launchConfig &&
        !isDeepStrictEqual(
          workerResumeRecipe({ ...session, launchConfig: record.launchConfig }),
          recipe
        )))
  ) {
    unavailable()
  }
  return recipe
}

export function verifyWorkerPane(
  runtime: Pick<KnotportRuntimeService, 'getLaunchStatementForPaneKey'>,
  custody: WorkerCustody,
  worktreeId: string,
  paneKey: string
) {
  const expected = workerResume(custody, worktreeId)
  const { session } = custody
  const actual = runtime.getLaunchStatementForPaneKey(paneKey, session.agent)
  if (
    !actual ||
    actual.workerPermission !== expected.workerPermission ||
    !isDeepStrictEqual(
      workerRecipe({
        ...session,
        providerSession: { ...session.providerSession, permissionMode: undefined },
        launchConfig: actual
      }),
      expected
    )
  ) {
    unavailable()
  }
}

export function workerTerminalAuthority(
  runtime: Pick<
    KnotportRuntimeService,
    'getTerminalPaneKey' | 'getTerminalProcessIncarnation' | 'getOrchestrationDispatchAuthority'
  >,
  terminalHandle: string
) {
  const authority = runtime.getOrchestrationDispatchAuthority(terminalHandle)
  const paneKey = authority?.paneKey ?? runtime.getTerminalPaneKey(terminalHandle)
  const processIncarnation =
    authority?.processIncarnation ?? runtime.getTerminalProcessIncarnation(terminalHandle)
  if (!paneKey || !processIncarnation) {
    return null
  }
  return {
    paneKey,
    processIncarnation,
    ...(authority?.launchTokenHash ? { launchTokenHash: authority.launchTokenHash } : {}),
    ...(authority?.hostScope ? { hostScope: JSON.stringify(authority.hostScope) } : {})
  }
}
