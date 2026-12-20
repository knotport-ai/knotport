import {
  githubWorkerInitiator,
  retainGithubWorkerDelegation,
  scopeGithubWorkerStart
} from '../../../../../orchestration/workers/launch/worker-github-authority'
import type { TuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentLaunchModeReceipt as WorkerStartModeReceipt } from '../../../../../../../shared/agent-launch/contracts/agent-launch-intent'
import {
  reusedWorkerLaunchReceipt,
  type OrchestrationWorkerLaunchReceipt
} from './launch/worker-launch-preferences'
import { resolveDispatchAssigneeParty } from '../../../../../orchestration/addressing/orchestration-party'
import type { WorkerStartInput } from './worker-start-input'
import type { startLocalWorker } from './local-worker-start'
import { startingDispatchCreator } from '../../runs/dispatch-creator'
import { refuseClaimedWorkerTerminal } from '../../../../../orchestration/db/worker-dispatch/worker-terminal-claim'
import { qualifyLiveWorkerFollowUp } from './admission/worker-start-authority'
import { resolveAdmittedNestedWorkerMaxDepth } from './admission/worker-breadth-limit'
import { prepareRetainedWorkerChat } from '../follow-up/worker-follow-up-placement'
import { assertWorkerFollowUpUnclaimed } from '../../../../../orchestration/db/dispatch-context/worker-follow-up-lineage'
import type { WorkerEffect } from './placement/worker-placement-topology'

export async function createLocalWorkerStartDispatch(
  {
    runtime,
    db,
    bindRun,
    taskDeps,
    coordinator,
    callerSession,
    callerProvenance,
    existingTask,
    orchestrationMutation,
    helperCreator,
    followUp,
    chatLineage
  }: Parameters<typeof startLocalWorker>[0],
  {
    params,
    requestedWorktree,
    createsWorktree,
    mode,
    resolvedWorktree,
    repoSelector,
    agent,
    launchReceipt
  }: {
    params: WorkerStartInput
    requestedWorktree: string
    createsWorktree: boolean
    mode: WorkerStartModeReceipt
    resolvedWorktree: { id: string; repoId: string } | undefined
    repoSelector: string | undefined
    agent: TuiAgent | undefined
    launchReceipt: OrchestrationWorkerLaunchReceipt
  }
) {
  const resolvedWorktreeId = resolvedWorktree?.id
  const initiator = callerProvenance && githubWorkerInitiator(callerProvenance)
  const retainedRun = followUp?.retainedChat ? bindRun() : undefined
  const githubWorkerScope = await scopeGithubWorkerStart(
    runtime,
    db,
    params.terminal ? undefined : initiator,
    { repoId: resolvedWorktree?.repoId, repoSelector, retryOf: params.retryOf }
  )
  if (retainedRun && followUp) {
    qualifyLiveWorkerFollowUp(
      runtime,
      coordinator,
      params.from,
      callerSession,
      retainedRun.id,
      followUp
    )
    assertWorkerFollowUpUnclaimed(db, followUp.of)
  }
  // No await from the native tab and claim checks through the Dispatch insert.
  const retained = followUp?.retainedChat
    ? prepareRetainedWorkerChat(
        runtime,
        db,
        followUp.retainedChat,
        resolvedWorktreeId,
        Boolean(params.terminal)
      )
    : undefined
  refuseClaimedWorkerTerminal(
    db,
    retained?.authority.handle ?? params.terminal,
    runtime,
    followUp?.of,
    retained?.authority.paneKey
  )
  const run = retainedRun ?? bindRun()
  const effects: WorkerEffect[] = resolvedWorktreeId
    ? [
        { kind: 'worktree', action: 'reused', id: resolvedWorktreeId },
        { kind: 'setup', action: 'not_applicable', state: 'not_applicable' }
      ]
    : []
  const startOptions = {
    worktree: requestedWorktree,
    ...(githubWorkerScope ? { githubWorkerScope } : {}),
    mode,
    resolvedWorktreeId: resolvedWorktreeId ?? null,
    name: params.name ?? null,
    repo: repoSelector ?? params.repo ?? null,
    baseBranch: params.baseBranch ?? null,
    ...(createsWorktree ? { displayName: params.displayName, comment: params.comment } : {}),
    terminal: params.terminal ?? null,
    agent: agent ?? null,
    // Mail from a reuse start that never binds still names the agent already running there.
    launch: params.terminal
      ? reusedWorkerLaunchReceipt(
          runtime,
          launchReceipt,
          resolveDispatchAssigneeParty(params.terminal, db)
        )
      : launchReceipt,
    timeoutMs: params.timeoutMs ?? 60_000,
    setup: createsWorktree ? (params.setup ?? 'run') : 'not_applicable',
    setupSource: createsWorktree
      ? params.setup
        ? 'explicit_request'
        : 'orchestration_default'
      : 'existing_worktree'
  }
  const started = db.createStartingWorkerDispatch({
    creator: startingDispatchCreator(
      runtime,
      params.from,
      callerSession,
      callerProvenance?.callerScope
    ),
    // A helper's creator may nest only as deep as its own profile allows, within the setting.
    maxDepth: resolveAdmittedNestedWorkerMaxDepth(
      runtime.getNestedWorkerMaxDepth(),
      helperCreator?.harness_profile
    ),
    requiredCreatorDispatchId: helperCreator?.id,
    taskId: existingTask?.id,
    taskSpec: params.spec,
    taskDoneMeans: params.doneMeans,
    taskChecks: params.checks,
    adoptTaskId: params.adoptTaskId,
    taskTitle: params.taskTitle,
    taskDeps,
    // A helper's Task sits under its creator's Task, so the Run's Task tree shows who started it.
    taskParentId: params.parent ?? helperCreator?.task_id,
    taskRunId: run.id,
    // A handle-less session creates root Tasks: Task lineage is recorded by terminal only.
    taskCreatedByTerminalHandle: coordinator?.terminalHandle ?? undefined,
    taskCreatedByPaneKey: coordinator?.paneKey ?? undefined,
    taskCreatedByProcessIncarnation: coordinator?.terminalHandle
      ? (runtime.getTerminalProcessIncarnation(coordinator.terminalHandle) ?? undefined)
      : undefined,
    taskCreatedByRunGeneration: run.consumer_generation,
    retryOf: params.retryOf,
    forceRetry: params.forceRetry,
    forceRetryReason: params.forceRetryReason,
    startOptions,
    runtimeEpoch: runtime.getRuntimeId(),
    mutationReceipt: orchestrationMutation,
    followUpOf: followUp?.of,
    retainedChat: retained
      ? {
          authority: retained.authority,
          worktreeId: retained.worktreeId,
          effects: [
            ...effects,
            { kind: 'terminal', role: 'agent', action: 'reused', id: retained.authority.handle }
          ]
        }
      : undefined,
    acceptedBy: followUp?.acceptedBy,
    takesMailOf: followUp?.takesMailOf,
    ...(params.origin ? { originRef: params.origin } : {}),
    ...(params.forQuestion ? { forMessageId: params.forQuestion } : {}),
    ...(chatLineage ? { chatLineage } : {}),
    ...(params.harnessProfile ? { harnessProfile: params.harnessProfile } : {}),
    ...(params.isolation ? { isolationReason: params.isolation } : {}),
    ...(params.timeBudgetMs !== undefined ? { timeBudgetMs: params.timeBudgetMs } : {}),
    ...(params.tokenBudget !== undefined ? { tokenBudget: params.tokenBudget } : {}),
    ...(params.pacing ? { pacing: params.pacing } : {})
  })
  if (githubWorkerScope) {
    retainGithubWorkerDelegation(db, started.dispatch.id, initiator)
  }
  return { run, started, retained, effects }
}
