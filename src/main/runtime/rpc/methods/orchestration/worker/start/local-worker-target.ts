import type { KnotportRuntimeService } from '../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../orchestration/db/orchestration-db'
import type { OrchestrationEntryCaller } from '../../../../../orchestration/addressing/orchestration-caller-identity'
import type { OrchestrationPartyIdentity } from '../../../../../../../shared/orchestration/mailbox/orchestration-party-identity'
import { resolveDispatchCallerWorktreeId } from '../../orchestration-caller-workspace'
import { resolveLocalWorkerStartLaunch } from './launch/worker-opencode-model-preflight'
import {
  assertExplicitWorkerUsable,
  explicitWorkerWorkspace
} from './placement/explicit-worker-terminal-validation'
import { resolveExistingWorkerWorkspace } from './placement/folder-worktree-placement'
import { resolveWorkerWorktreeCreationTarget } from './placement/worker-worktree-creation'
import {
  bindWorkerRetryCheckout,
  inheritedWorkerRetryCheckout,
  planWorkerSetupRetry
} from './readiness/worker-retry-setup'
import type { WorkerStartInput } from './worker-start-input'
import {
  refuseUnmatchedWorkerSelector,
  workerStartTargetLabel
} from './worker-start-selector-refusal'

export async function resolveLocalWorkerTarget(args: {
  runtime: KnotportRuntimeService
  db: OrchestrationDb
  params: WorkerStartInput
  terminal: OrchestrationPartyIdentity | undefined
  callerSession?: OrchestrationEntryCaller
  coordinator: OrchestrationPartyIdentity | null
}) {
  const { runtime, db, params, terminal, callerSession, coordinator } = args
  const requestedWorktree =
    params.worktree ?? (await explicitWorkerWorkspace(runtime, db, terminal))
  const createsWorktree = requestedWorktree === 'new-child' || requestedWorktree === 'new-top-level'
  const creationTargetFor = (callerWorktreeId: string) =>
    resolveWorkerWorktreeCreationTarget({
      runtime,
      requestedWorktree,
      repo: params.repo,
      callerWorktreeId,
      crossStoreParent: params.crossStoreParent
    })
  const coordinatorWorktreeId = await refuseUnmatchedWorkerSelector(
    { flag: '--from', value: params.from },
    () => resolveDispatchCallerWorktreeId(runtime, params.from, callerSession)
  )
  const existingWorktree =
    requestedWorktree === 'current' ? `id:${coordinatorWorktreeId}` : requestedWorktree
  const targetLabel = workerStartTargetLabel({ ...params, createsWorktree, requestedWorktree })
  const creationTarget = createsWorktree
    ? await creationTargetFor(coordinatorWorktreeId)
    : undefined
  const resolvedWorktree = await refuseUnmatchedWorkerSelector(targetLabel, () =>
    resolveExistingWorkerWorkspace(runtime, creationTarget, existingWorktree)
  )
  const previous = params.retryOf ? db.getWorkerDispatch(params.retryOf) : undefined
  const retrySetup = createsWorktree
    ? undefined
    : planWorkerSetupRetry(params, previous, resolvedWorktree?.id)
  const retryCheckout = inheritedWorkerRetryCheckout(
    previous,
    resolvedWorktree?.id,
    !resolvedWorktree?.hostId || resolvedWorktree.hostId === 'local'
  )
  const binding = bindWorkerRetryCheckout(runtime, retrySetup, retryCheckout)
  binding?.assertCheckout()
  const resolvedLaunch = await resolveLocalWorkerStartLaunch({
    params,
    createsWorktree,
    existingWorktree,
    targetLabel,
    runtime,
    allowsSetupRetry: Boolean(retrySetup),
    resolveTarget: async () =>
      creationTarget ? { repo: creationTarget.repoSelector } : { worktree: existingWorktree }
  })
  const { agent } = resolvedLaunch
  if (terminal) {
    await assertExplicitWorkerUsable({
      runtime,
      db,
      terminal,
      from: params.from,
      coordinator,
      resolvedWorktreeId: resolvedWorktree?.id
    })
  }
  return {
    requestedWorktree,
    createsWorktree,
    creationTarget,
    resolvedWorktree,
    retrySetup,
    binding,
    resolvedLaunch,
    agent
  }
}
