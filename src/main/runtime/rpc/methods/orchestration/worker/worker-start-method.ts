import { stopHelperAfterStart } from './worker-stop'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { z } from 'zod'
import { notShared, type RpcContext } from '../../../core'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import { startFederatedWorker } from '../../../../orchestration/legacy-remote-home/federated-worker-start'
import { startLocalWorker } from './start/local-worker-start'
import type { WorkerFollowUp } from './follow-up/worker-follow-up-placement'
import { withWorkerStartNext } from '../receipt-next'
import { resolveOrchestrationCaller } from '../runs/run-scope'
import {
  assertHelperStartScope,
  assertPeerWorkerPlacement,
  resolveWorkerStartRun,
  qualifyLiveWorkerFollowUp
} from './start/admission/worker-start-authority'
import { parseTaskDeps } from './start/admission/task-deps-argument'
import { WorkerStartParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import {
  isWorkerStartTimeoutWithinTimerLimit,
  resolveWorkerStartReadinessTimeoutMs
} from '../../../../../../shared/orchestration/orchestration-timing-budgets'
import { buildOrchestrationTaskDisplayMetadata } from '../../../../../../shared/orchestration/orchestration-task-display'
import { assertWorkerStartTaskSpecWithinPromptBudget } from './start/admission/worker-start-prompt-budget'
import { KNOTPORT_SESSION_ADDRESS_PREFIX } from '../../../../../../shared/agent-session/identity/knotport-session-address-prefix'
import { ORCHESTRATION_SESSION_CALLER_ERROR_CODES as SESSION_CODES } from '../../../../../../shared/orchestration/orchestration-session-caller-codes'
import { resolveDispatchCreator } from '../runs/dispatch-creator'
import { withWorkerItemReceipt, workerStartOrigin } from '../../bots-items-worker-origin'
import { ownersWorkerStartNotes } from './start/owners-worker-start-notes'
import { escalatingRetryLimit } from './start/worker-retry-limit-escalation'
import { decideStartMode, reportWorkerFallback } from './start/worker-chat-lineage'
import { withKeepOpenDefault } from './start/worker-keep-open-default'
import { withWorkerStartLaunchDefaults } from './start/worker-start-launch-defaults'
import type { WorkerStartInput } from './start/worker-start-input'
import { withTerminalUsage } from './start/worker-start-terminal-usage'
import { snapshotCoordinatorChatPermission } from './start/worker-chat-permission'
import { prepareWorkerQuestionLink } from './start/worker-question-link'
import {
  assertActiveWorkerBreadthLimit,
  assertCallerMayDispatchWorker,
  bindRunWithinBreadthLimit
} from './start/admission/worker-breadth-limit'
export {
  assertActiveWorkerBreadthLimit,
  MAX_ACTIVE_WORKERS_DEFAULT
} from './start/admission/worker-breadth-limit'

export const ORCHESTRATION_WORKER_START_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.workerStart',
    access: {
      kind: 'writes',
      caller: 'from',
      server: 'on',
      targets: {
        task: 'task',
        parent: 'task',
        deps: 'task',
        run: 'run',
        retryOf: 'dispatch',
        terminal: 'worker',
        adoptTaskId: 'task'
      }
    },
    requires: ['accounts'],
    ...notShared('workspace'),
    params: WorkerStartParams,
    handler: async (params, ctx) => escalatingRetryLimit(ctx, () => startWorker(params, ctx))
  })
]

/** worker-start, and a follow-up sent to a finished worker, which is worker-start run for the sender. */
export async function startWorker(
  startParams: z.infer<typeof WorkerStartParams>,
  ctx: RpcContext,
  startFollowUp?: WorkerFollowUp
): Promise<unknown> {
  const { runtime, orchestrationMutation, orchestrationCaller } = ctx
  if (startParams.origin !== undefined && startParams.on) {
    throw new OrchestrationError(
      'invalid_argument',
      "--item can't be combined with --on: worker-start --item starts workers on this computer, where the item is. No effects were applied.",
      { effectsApplied: false }
    )
  }
  assertCallerMayDispatchWorker(runtime, orchestrationCaller)
  const noted = ownersWorkerStartNotes(ctx)
  const ownStart = !startFollowUp && !startParams.retryOf && !startParams.on
  const checked = await workerStartOrigin(startParams.origin, ctx, ownStart, startFollowUp?.of)
  const prepared = await prepareWorkerStart(
    checked ? { ...startParams, origin: checked.origin } : startParams,
    ctx,
    startFollowUp
  )
  const { params, followUp, coordinator, bindRun, helperCreator, taskDeps, existingTask, withRun } =
    prepared
  const db = runtime.getOrchestrationDb()
  const activeRunId = !followUp ? (params.run ?? existingTask?.run_id) : undefined
  if (activeRunId) {
    assertActiveWorkerBreadthLimit(db, activeRunId)
  }
  const checkedBindRun = bindRunWithinBreadthLimit(db, bindRun, Boolean(followUp))
  const { linkedParams, withLink } = prepareWorkerQuestionLink(
    db,
    params,
    coordinator,
    followUp?.of
  )
  const { mode, chatLineage } = decideStartMode(runtime, db, params, orchestrationCaller, followUp)
  if (params.on) {
    // Remote workers are terminal-only; carry the mode receipt to explain structured-preference fallback.
    const parentPermission = snapshotCoordinatorChatPermission(orchestrationCaller)
    const receipt = await startFederatedWorker({
      params: linkedParams,
      runtime,
      db,
      bindRunId: () => checkedBindRun().id,
      task: existingTask,
      taskDeps,
      orchestrationMutation,
      callerSession: orchestrationCaller,
      callerScope: ctx.callerScope,
      ...(parentPermission ? { parentPermission } : {})
    })
    noted.ofRequest(receipt)
    await stopHelperAfterStart(runtime, receipt, orchestrationMutation)
    const placed = receipt && typeof receipt === 'object' ? { ...receipt, mode } : receipt
    return withLink(withRun(withKeepOpenDefault(runtime, params.worktree, placed)))
  }
  const effectiveTimeBudgetMs = params.timeBudgetMs ?? params.timeoutMs
  const receipt = await startLocalWorker({
    params: {
      ...linkedParams,
      ...(effectiveTimeBudgetMs !== undefined ? { timeBudgetMs: effectiveTimeBudgetMs } : {}),
      timeoutMs: resolveWorkerStartReadinessTimeoutMs(params.timeoutMs)
    },
    runtime,
    db,
    bindRun: checkedBindRun,
    taskDeps,
    coordinator,
    callerSession: orchestrationCaller,
    callerProvenance: ctx,
    existingTask,
    orchestrationMutation,
    mode,
    chatLineage,
    helperCreator,
    followUp,
    // A retry is a new worker too: the start it retries told the owner nothing.
    onOutcome: followUp ? noted.ofRequest : noted.ofNewWorker
  })
  await stopHelperAfterStart(runtime, receipt, orchestrationMutation)
  const note = { itemUid: checked?.itemUid, chatLineage, terminal: params.terminal }
  reportWorkerFallback(runtime, note, receipt)
  const next = withKeepOpenDefault(runtime, params.worktree, withWorkerStartNext(receipt))
  const started = withTerminalUsage(runtime, withLink(withRun(next)))
  return withWorkerItemReceipt(started, ctx, {
    linkedItem: checked?.linkedItem,
    ownStart,
    fromChat: Boolean(chatLineage)
  })
}

/** What every start checks and binds before it is placed, here or on a paired server. */
export async function prepareWorkerStart(
  params: WorkerStartInput,
  {
    runtime,
    orchestrationCompatibilityEvidence,
    orchestrationCaller
  }: Omit<RpcContext, 'orchestrationMutation'>,
  followUp?: WorkerFollowUp
) {
  if (!isWorkerStartTimeoutWithinTimerLimit(params.timeoutMs)) {
    throw new OrchestrationError(
      'invalid_argument',
      '--timeout-ms is too large for worker-start transport grace; the derived timeout must fit within the timer limit.'
    )
  }
  if (params.on && params.terminal?.startsWith(KNOTPORT_SESSION_ADDRESS_PREFIX)) {
    // Refused here, before any remote call: a Knotport session ID names a chat only on its own host.
    throw new OrchestrationError(
      SESSION_CODES.hostBoundary,
      `${params.terminal} names a chat by its Knotport session ID, which identifies it only on the host that runs it. Run worker-start on that host. No effects were applied.`,
      { effectsApplied: false }
    )
  }
  if (params.adoptTaskId !== undefined && orchestrationCaller?.kind !== 'peer') {
    throw new OrchestrationError(
      'invalid_argument',
      'Only the paired Knotport coordinating a Run names its Task IDs. No effects were applied.',
      { effectsApplied: false }
    )
  }
  const placement = params.worktree ?? 'current'
  if (
    params.crossStoreParent &&
    (orchestrationCaller?.kind !== 'peer' || placement !== 'new-child')
  ) {
    throw new OrchestrationError(
      'invalid_argument',
      "Only the paired Knotport coordinating a Run names its own workspace as a new-child's parent. No effects were applied.",
      { effectsApplied: false }
    )
  }
  // A paired Knotport's new-child nests under its own workspace, named by the parent it sends.
  // A retry without --worktree may inherit the retried Dispatch's workspace below.
  if (params.worktree !== undefined || !params.retryOf) {
    assertPeerWorkerPlacement(orchestrationCaller, followUp, params, placement)
  }
  const db = runtime.getOrchestrationDb()
  const coordinator = resolveOrchestrationCaller(runtime, {
    callerTerminalHandle: params.from,
    callerEvidence: orchestrationCompatibilityEvidence,
    callerSession: orchestrationCaller
  })
  if (params.spec) {
    // Before the Run resolves, so a refused spec cannot leave a new Run bound.
    await assertWorkerStartTaskSpecWithinPromptBudget(params.spec)
  }
  const taskDeps = parseTaskDeps(params.deps)
  const qualified = followUp
    ? qualifyLiveWorkerFollowUp(
        runtime,
        coordinator,
        params.from,
        orchestrationCaller,
        params.run!,
        followUp
      )
    : undefined
  const { bindRun, helperCreator } = qualified
    ? { bindRun: () => ({ run: qualified.run, created: false }), helperCreator: qualified.creator }
    : resolveWorkerStartRun(runtime, {
        coordinator,
        from: params.from,
        callerSession: orchestrationCaller,
        runId: params.run,
        // The Run takes the title its first Task gets.
        objective: params.spec
          ? buildOrchestrationTaskDisplayMetadata({
              spec: params.spec,
              taskTitle: params.taskTitle
            }).taskTitle
          : undefined,
        taskReferences: [...(params.parent ? [params.parent] : []), ...(taskDeps ?? [])]
      })
  // Name the Run in every receipt so a reused, stale binding is visible.
  const withRun = (receipt: unknown): unknown => {
    if (!receipt || typeof receipt !== 'object') {
      return receipt
    }
    const { run, created } = bindRun()
    return { ...receipt, run: { id: run.id, objective: run.objective, created } }
  }
  const existingTask = params.task ? db.getTask(params.task) : undefined
  // --task excludes --spec, so this never creates a Run.
  if (params.task && (!existingTask || existingTask.run_id !== bindRun().run.id)) {
    throw new OrchestrationError(
      'task_not_found',
      `Task ${params.task} was not found in Run ${bindRun().run.id}.`
    )
  }
  if (helperCreator && !followUp) {
    assertHelperStartScope(db, helperCreator, {
      task: existingTask,
      params,
      ...(followUp ? { followUp } : {})
    })
  }
  if (existingTask) {
    await assertWorkerStartTaskSpecWithinPromptBudget(existingTask.spec)
  }
  if (followUp) {
    const placement = await followUp.place(() => {
      if (
        helperCreator &&
        db.resolveCreatorDispatchId(
          resolveDispatchCreator(runtime, params.from, orchestrationCaller)
        ) !== helperCreator.id
      ) {
        throw new OrchestrationError(
          'consumer_fenced',
          `Dispatch ${helperCreator.id} is no longer this caller's active work. No effects were applied.`,
          { effectsApplied: false }
        )
      }
    })
    const { delivery, worktreeId, reopen, retainedChat, earlierWork, ...launchPlacement } =
      placement
    const spec = [params.spec, delivery === 'started_fresh' ? earlierWork : undefined]
      .filter(Boolean)
      .join('\n\n')
    params = { ...params, worktree: `id:${worktreeId}`, ...launchPlacement, spec }
    followUp = { ...followUp, reopen, retainedChat, earlierWork }
    await assertWorkerStartTaskSpecWithinPromptBudget(spec)
  } else {
    params = await withWorkerStartLaunchDefaults(runtime, db, existingTask?.id, params)
    if (params.worktree === undefined && params.retryOf) {
      assertPeerWorkerPlacement(orchestrationCaller, followUp, params, 'current')
    }
  }
  return {
    params,
    followUp,
    coordinator,
    bindRun,
    helperCreator,
    taskDeps,
    existingTask,
    withRun
  }
}
