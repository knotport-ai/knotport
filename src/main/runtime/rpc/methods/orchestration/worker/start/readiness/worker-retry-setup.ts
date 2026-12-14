import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'
import type { WorkerDispatchRow } from '../../../../../../orchestration/db/orchestration-records'
import { bindWorkerTerminal } from '../../../../../../orchestration/db/worker-terminal/worker-bound-terminals'
import type { WorkerEffect, WorkerSetupReceipt } from '../placement/worker-placement-topology'
import type { WorkerStartInput } from '../worker-start-input'
import { persistWorkerSetupWaitOutcome } from './worker-setup-gate'

import {
  assertWorkerRetryCheckout,
  type WorkerRetryCheckout
} from '../../../../../../workspaces/startup/worker-retry-checkout-instance'

export type WorkerSetupRetry = WorkerRetryCheckout & { receipt: WorkerSetupReceipt }

/** Carry the original registration through later attempts even when Setup already passed. */
export function inheritedWorkerRetryCheckout(
  previous: WorkerDispatchRow | undefined,
  worktreeId: string | undefined,
  localTarget: boolean
): WorkerRetryCheckout | undefined {
  if (!previous || !worktreeId || previous.worktree_id !== worktreeId) {
    return undefined
  }
  const effects: WorkerEffect[] = JSON.parse(previous.effects)
  const original = effects.find((effect) => effect.kind === 'worktree' && effect.id === worktreeId)
  const setup = effects.find((effect) => effect.kind === 'setup')
  // A reused effect has an instance only if a prior explicit retry carried it forward.
  if (
    original?.workspaceInstanceId &&
    (original.action === 'reused' ||
      (localTarget && setup?.effective === 'run' && setup.startupPolicy === 'wait-for-setup'))
  ) {
    return { worktreeId, instanceId: original.workspaceInstanceId }
  }
  return undefined
}

export function planWorkerSetupRetry(
  params: Pick<WorkerStartInput, 'setup' | 'terminal'>,
  previous:
    | Pick<WorkerDispatchRow, 'state' | 'setup_state' | 'effects' | 'worktree_id'>
    | undefined,
  worktreeId: string | undefined
): WorkerSetupRetry | undefined {
  if (
    !previous ||
    !['failed', 'stopped', 'abandoned'].includes(previous.state) ||
    previous.setup_state === 'succeeded'
  ) {
    return undefined
  }
  // The database wrote these records from WorkerEffect. Older terminal-gated failures may
  // still say "running" when their agent pane exits before readiness classifies Setup.
  const effects: WorkerEffect[] = JSON.parse(previous.effects)
  const setup = effects.find((effect) => effect.kind === 'setup')
  if (
    setup?.effective !== 'run' ||
    setup.startupPolicy !== 'wait-for-setup' ||
    setup.state === 'succeeded'
  ) {
    return undefined
  }
  if (params.setup !== 'run' || params.terminal) {
    throw new OrchestrationError(
      'setup_retry_required',
      'Setup has no recorded success for this worker. Retry with the same --retry-of and add --setup run to run Setup before starting the worker.',
      { effectsApplied: false }
    )
  }
  if (previous.setup_state !== 'failed' && setup.state !== 'failed') {
    throw new OrchestrationError(
      'setup_outcome_unknown',
      'Setup has no confirmed outcome. Inspect the Setup terminal before starting another attempt.',
      { effectsApplied: false }
    )
  }
  const original = effects.find((effect) => effect.kind === 'worktree' && effect.id === worktreeId)
  if (!worktreeId || worktreeId !== previous.worktree_id || !original?.workspaceInstanceId) {
    throw new OrchestrationError(
      'worker_workspace_gone',
      'The previous Setup checkout could not be verified. Choose a new worktree and explicitly run Setup there.',
      { effectsApplied: false }
    )
  }
  return {
    worktreeId,
    instanceId: original.workspaceInstanceId,
    receipt: {
      requested: 'run',
      effective: 'run',
      source: 'explicit_retry',
      hookFound: true,
      startupPolicy: 'wait-for-setup',
      state: 'running'
    }
  }
}

export function bindWorkerRetryCheckout(
  runtime: KnotportRuntimeService,
  retrySetup: WorkerSetupRetry | undefined,
  inherited: WorkerRetryCheckout | undefined
) {
  const checkout = retrySetup
    ? { worktreeId: retrySetup.worktreeId, instanceId: retrySetup.instanceId }
    : inherited
  if (!checkout) {
    return undefined
  }
  return {
    checkout,
    assertCheckout: () => assertWorkerRetryCheckout(runtime.requireStore(), checkout)
  }
}

export function recordWorkerRetryCheckout(
  db: OrchestrationDb,
  dispatchId: string,
  effects: WorkerEffect[],
  checkout: WorkerRetryCheckout | undefined
): void {
  const worktree = checkout && effects.find((effect) => effect.kind === 'worktree')
  if (checkout && worktree) {
    worktree.workspaceInstanceId = checkout.instanceId
    // Preserve the binding even if this attempt fails before an agent surface is created.
    db.recordWorkerStage({
      dispatchId,
      stage: 'terminal_create',
      worktreeId: checkout.worktreeId,
      effects
    })
  }
}

export async function executeWorkerSetupRetry(args: {
  db: OrchestrationDb
  runtime: KnotportRuntimeService
  retry: WorkerSetupRetry
  dispatchId: string
  effects: WorkerEffect[]
  receipt: WorkerSetupReceipt
  timeoutMs: number
}): Promise<void> {
  const { runtime, retry, receipt, dispatchId, db, effects } = args
  const setup = effects.find((effect) => effect.kind === 'setup')
  if (setup) {
    Object.assign(setup, receipt, { action: 'run' })
  }
  const record = (stage: string): void => {
    if (setup) {
      setup.state = receipt.state
    }
    db.recordWorkerStage({
      dispatchId,
      worktreeId: retry.worktreeId,
      stage,
      setupState: receipt.state,
      effects
    })
  }
  record('setup_wait')
  let exitCode: number | null
  try {
    const signal = AbortSignal.timeout(args.timeoutMs)
    const { handle, verifyCheckout } = await runtime.startRetriedWorkerSetup(
      retry.worktreeId,
      retry.instanceId,
      signal
    )
    if (setup) {
      setup.terminalId = handle
    }
    effects.push({ kind: 'terminal', role: 'setup', action: 'created', id: handle })
    const paneKey = runtime.getTerminalPaneKey(handle)
    if (paneKey) {
      bindWorkerTerminal(db, { dispatchId, terminalHandle: handle, paneKey, role: 'setup' })
    }
    record('setup_wait')
    const completion = await runtime.waitForSetupTerminalCompletion(handle, signal, true)
    exitCode = completion.exitCode
    if (exitCode === 0) {
      await verifyCheckout()
    }
  } catch (error) {
    record('setup_unconfirmed')
    throw error
  }
  if (exitCode === null) {
    record('setup_unconfirmed')
    throw new Error('Setup completion could not be verified.')
  }
  receipt.state = exitCode === 0 ? 'succeeded' : 'failed'
  record(exitCode === 0 ? 'setup_settled' : 'setup_failed')
  if (exitCode !== 0) {
    throw new Error(`Setup failed (exit ${exitCode}).`)
  }
}

export async function recordFailedWorkerSetupOutcome(args: {
  runtime: KnotportRuntimeService
  db: OrchestrationDb
  dispatchId: string
  worktreeId: string
  terminalHandle: string
  setup: WorkerSetupReceipt
  effects: WorkerEffect[]
}): Promise<void> {
  if (args.setup.startupPolicy !== 'wait-for-setup' || args.setup.state !== 'running') {
    return
  }
  const handle = args.effects.find((effect) => effect.kind === 'setup')?.terminalId
  if (!handle) {
    return
  }
  // The agent pane can exit first. Record only the Setup pane's own completion evidence.
  const completion = await args.runtime
    .waitForSetupTerminalCompletion(handle, AbortSignal.timeout(500), true)
    .catch(() => null)
  if (completion?.exitCode != null) {
    persistWorkerSetupWaitOutcome({
      ...args,
      wait: { satisfied: completion.exitCode === 0, status: 'exited' }
    })
  }
}
