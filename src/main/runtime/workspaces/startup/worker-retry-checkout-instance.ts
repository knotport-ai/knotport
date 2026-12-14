import { pendingWorktreeRemovals } from '../../../workspaces/removal/worktree-removal-table'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import { OrchestrationError } from '../../orchestration/orchestration-error'

export type WorkerRetryCheckout = { worktreeId: string; instanceId: string }

export function replacedWorkerRetryCheckout(): OrchestrationError {
  return new OrchestrationError(
    'worker_workspace_gone',
    'The original Setup checkout is unavailable or has been replaced. Choose a new worktree and explicitly run Setup there.'
  )
}

/** Same-id, same-path registrations can be different instances. Read the current local alias. */
export function assertWorkerRetryCheckout(
  store: Pick<RuntimeStore, 'peekWorktreeMetaForHost'> | null | undefined,
  checkout: WorkerRetryCheckout
): void {
  const { worktreeId, instanceId } = checkout
  if (
    store?.peekWorktreeMetaForHost?.(worktreeId, 'local')?.instanceId !== instanceId ||
    pendingWorktreeRemovals.has(worktreeId)
  ) {
    throw replacedWorkerRetryCheckout()
  }
}
