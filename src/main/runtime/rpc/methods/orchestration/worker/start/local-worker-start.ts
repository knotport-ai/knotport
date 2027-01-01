import { queueBehindAgentSlot } from './readiness/worker-agent-slot-gate'
import {
  PoolClosed,
  workerPoolLifetime
} from '../../../../../orchestration/workers/agent-slots/worker-pool-lifetime'
import { resolveLocalWorkerTarget } from './local-worker-target'
import { createLocalWorkerStartDispatch } from './local-worker-start-dispatch'
import { preflightWorkerLaunchMode } from './launch/worker-agent-host-preflight'
import { EXISTING_WORKTREE_SETUP, placeWorkerAgent } from './placement/worker-start-agent-placement'
import {
  persistGatedSetupSpawnFailure,
  persistWorkerReadinessStage
} from './readiness/worker-setup-gate'
import { failWorkerStartWithReceipt } from './worker-start-receipt'
import { resolveDispatchAssigneeParty } from '../../../../../orchestration/addressing/orchestration-party'
import { chatAssigneeOf } from '../../chat-assignee-admission'
import { recordCreatedWorkerTerminalCustody } from './placement/created-worker-terminal-custody'
import {
  closeFailedSetupOnceRetryReady,
  releaseRetriedWorkerTerminal
} from '../release/retried-worker-terminal-release'
import { createWorkerTerminalBinder } from './placement/worker-placement-topology'
import { joinWorkerStartWarnings } from './launch/worker-launch-preferences'
import { buildWorkerReadinessState } from './readiness/carried-worker-readiness'
import { deliverAndSettleWorkerStartReadiness } from './readiness/worker-start-readiness-settlement'
import { handOverWhenReady, wakeReusedSleptAgent } from './readiness/placed-worker-readiness'
import {
  prepareWorkerStartCard,
  recordWorkerStartOutcome
} from '../../../../../orchestration/workers/launch/worker-start-card'
import { rebindReusedStructuredWorker } from '../../structured-workers/orchestration-structured-worker-session'
import { placedWorkerParty } from '../follow-up/worker-follow-up-placement'
import {
  executeWorkerSetupRetry,
  recordFailedWorkerSetupOutcome,
  recordWorkerRetryCheckout
} from './readiness/worker-retry-setup'
import type { LocalWorkerStart } from './local-worker-start-input'

export async function startLocalWorker(args: LocalWorkerStart): Promise<unknown> {
  const { runtime, db, coordinator, callerSession, orchestrationMutation, followUp } = args
  const lifetime = workerPoolLifetime(runtime, db)
  const recordStart = prepareWorkerStartCard(runtime, callerSession)
  // `--terminal` names a party: a chat by its `/clear` root address, as its Dispatch does.
  const terminal = args.params.terminal && resolveDispatchAssigneeParty(args.params.terminal, db)
  const params = terminal ? { ...args.params, terminal: terminal.address } : args.params
  const chat = terminal ? chatAssigneeOf(terminal) : null
  const {
    requestedWorktree,
    createsWorktree,
    creationTarget,
    workerFolder,
    resolvedWorktree,
    retrySetup,
    binding,
    resolvedLaunch,
    agent
  } = await resolveLocalWorkerTarget({
    runtime,
    db,
    params,
    terminal: terminal || undefined,
    callerSession,
    coordinator,
    followUp: Boolean(followUp)
  })
  const preflight = await preflightWorkerLaunchMode({
    ...args,
    params,
    agent,
    resolvedWorktree,
    creationTarget,
    chat,
    resolvedLaunch
  })
  let { mode } = preflight
  const { launch, warning: retryLaunchWarning } = preflight
  if (followUp?.retainedChat) {
    await runtime.ensureStructuredAgentSessionHost()
  }
  const { run, started, retained, effects } = await createLocalWorkerStartDispatch(args, {
    params,
    requestedWorktree,
    createsWorktree,
    mode,
    // Its own folder is made for the Dispatch, so there is none to record yet.
    resolvedWorktree: workerFolder ? undefined : resolvedWorktree,
    repoSelector: creationTarget?.repoSelector,
    agent,
    launchReceipt: launch.receipt
  })
  recordWorkerRetryCheckout(db, started.dispatch.id, effects, binding?.checkout)
  const task = started.task
  const dispatch = { runtime, db, dispatchId: started.dispatch.id }
  const taskIds = { runId: run.id, taskId: task.id }
  const timeoutMs = params.timeoutMs ?? 60_000
  let terminalHandle = params.terminal
  let placed: Awaited<ReturnType<typeof placeWorkerAgent>> | undefined
  let failedStage = 'terminal_create'
  const onStage = (stage: string) => void (failedStage = stage)
  let result: unknown
  const retryReceipt = retrySetup?.receipt
  const failStart = async (error: unknown, stage = failedStage): Promise<unknown> => {
    const setup = placed?.setupReceipt ?? retryReceipt ?? EXISTING_WORKTREE_SETUP
    if (placed) {
      await recordFailedWorkerSetupOutcome({
        ...dispatch,
        worktreeId: placed.worktree.id,
        terminalHandle: placed.terminalHandle,
        setup,
        effects
      })
    }
    lifetime.throwIfAborted()
    return failWorkerStartWithReceipt({
      ...dispatch,
      ...taskIds,
      structuredSession: placed?.structuredSession ?? null,
      failedStage: stage,
      error,
      setup,
      launch: placed?.launch ?? launch.receipt,
      mode,
      warning: joinWorkerStartWarnings(retryLaunchWarning, placed?.warning)
    })
  }
  const recordOutcome = (outcome: unknown): void => {
    closeFailedSetupOnceRetryReady(runtime, db, params.retryOf, outcome)
    recordWorkerStartOutcome(recordStart, outcome, {
      reusedTerminal: Boolean(params.terminal),
      dispatchId: started.dispatch.id,
      taskId: task.id,
      workerAddress: terminalHandle,
      task: task.spec,
      agent: agent ?? null,
      followUp: args.followUp && { of: args.followUp.of, reopened: Boolean(placed?.reopened) }
    })
    args.onOutcome?.(outcome)
  }
  const launchWorker = async () => {
    binding?.assertCheckout()
    releaseRetriedWorkerTerminal(runtime, db, params)
    if (retrySetup && retryReceipt) {
      onStage('setup_wait')
      await executeWorkerSetupRetry({
        ...dispatch,
        retry: retrySetup,
        receipt: retryReceipt,
        effects,
        timeoutMs
      })
    }
    binding?.assertCheckout()
    placed = await placeWorkerAgent({
      ...binding,
      ...dispatch,
      taskId: task.id,
      params,
      requestedWorktree,
      creationTarget,
      workerFolder,
      orchestrationRunId: run.id,
      resolvedWorktree,
      mode,
      agent,
      launch,
      effects,
      onStage,
      followUp:
        retained && followUp && !terminal ? { ...followUp, reopen: retained.publish } : followUp
    })
    if (retryReceipt) {
      placed.setupReceipt = retryReceipt
    }
    // New worktrees resolve host support after creation, so the final mode receipt may differ from preflight.
    mode = placed.mode
    terminalHandle = placed.terminalHandle
    const { structuredSession, setupReceipt, worktree } = placed
    const { workerChat, external, created, authority } = placedWorkerParty(placed, chat, terminal)
    const setupStage = {
      db,
      dispatchId: started.dispatch.id,
      worktreeId: worktree.id,
      terminalHandle,
      setup: setupReceipt,
      resumedPane: placed.reopened?.resumedPane,
      launchBinding: placed.binding,
      effects
    }
    recordCreatedWorkerTerminalCustody(runtime, setupStage, created && !structuredSession)
    binding?.assertCheckout()
    if (persistGatedSetupSpawnFailure(setupStage)) {
      failedStage = 'setup_start'
      throw new Error('Setup terminal failed to start before the gated agent launch.')
    }
    if (!retained) {
      persistWorkerReadinessStage(setupStage)
    }

    const launchedAt = Date.now()
    failedStage = 'agent_readiness'
    // A structured worker's setup gate and its preamble's wait share one deadline: the timeout.
    const readinessDeadline = Date.now() + timeoutMs
    const { requestId, readiness, carriedDelivery } = buildWorkerReadinessState({
      runtime,
      setupStage,
      agent,
      reusesTerminal: Boolean(params.terminal),
      placed,
      requestId: orchestrationMutation?.requestId ?? started.dispatch.id
    })
    const sleptIncarnation = await wakeReusedSleptAgent(runtime, placed, workerChat, timeoutMs)
    lifetime.throwIfAborted()
    // Fixed now: the hand-over may run later, from the background wait.
    const [placement, handle] = [placed, terminalHandle]
    const warning = joinWorkerStartWarnings(retryLaunchWarning, placement.warning)
    const awaitingReceipt = { ...taskIds, launch: placed.launch, mode, warning }
    const bindTerminal = createWorkerTerminalBinder({
      runtime,
      setupStage,
      authority,
      external,
      sleptProcessIncarnation: sleptIncarnation,
      retained
    })
    if (placement.startupPromptCarried) {
      bindTerminal()
    }
    const handOver = async (deliveryDeadline = readinessDeadline): Promise<unknown> => {
      binding?.assertCheckout()
      bindTerminal()
      if (workerChat) {
        rebindReusedStructuredWorker(handle, db)
      }
      return deliverAndSettleWorkerStartReadiness({
        ...dispatch,
        run,
        task: placement.extraSpec
          ? { ...task, spec: `${task.spec}\n\n${placement.extraSpec}` }
          : task,
        dispatchDepth: started.dispatch.depth,
        structuredSession,
        terminalHandle: handle,
        coordinatorHandle: params.from,
        devMode: params.devMode,
        requestId,
        agent: agent ?? null,
        launchedAgent: external || workerChat ? null : (agent ?? null),
        ...carriedDelivery(),
        setupReceipt,
        launchReceipt: placement.launch,
        mode,
        timeoutMs,
        readinessDeadline: deliveryDeadline,
        effects,
        terminalRevealWarning: warning,
        assertCheckout: binding?.assertCheckout,
        onStage
      })
    }
    return handOverWhenReady({
      runtime,
      structuredSession,
      workerChat: Boolean(workerChat),
      setupStage,
      readiness,
      timeoutMs,
      readinessDeadline,
      launchedAt,
      receipt: awaitingReceipt,
      onSetupFailed: () => onStage('setup_wait'),
      handOver,
      bindTerminal,
      onHandedOver: recordOutcome,
      fail: failStart
    })
  }
  try {
    result =
      agent && !params.terminal && !retained
        ? await queueBehindAgentSlot(
            {
              runtime,
              agent,
              setupStage: { db, dispatchId: started.dispatch.id },
              receipt: { ...taskIds, launch: launch.receipt, mode, warning: retryLaunchWarning },
              timeoutMs,
              onHandedOver: recordOutcome,
              fail: failStart
            },
            launchWorker
          )
        : await launchWorker()
  } catch (error) {
    lifetime.throwIfAborted()
    if (error instanceof PoolClosed) {
      throw error
    }
    result = await failStart(error)
  }
  lifetime.throwIfAborted()
  recordOutcome(result)
  return result
}
