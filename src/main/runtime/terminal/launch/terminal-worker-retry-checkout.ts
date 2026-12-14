import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import {
  assertWorkerRetryCheckout,
  replacedWorkerRetryCheckout,
  type WorkerRetryCheckout
} from '../../workspaces/startup/worker-retry-checkout-instance'
import { triggerTerminalSpawnPushTargetMaterialization } from './runtime-terminal-spawn-push-target-materialization'
import type { TerminalCreateOptions } from './terminal-create-options'
import type { ResolvedTerminalWorkspaceLaunchTarget } from './terminal-workspace-launch-target'

export async function resolveWorkerRetryTerminalScope(
  store: RuntimeStore | null | undefined,
  selector: string,
  checkout: WorkerRetryCheckout,
  lookup: () => Promise<ResolvedTerminalWorkspaceLaunchTarget>
) {
  assertWorkerRetryCheckout(store, checkout)
  if (selector !== `id:${checkout.worktreeId}`) {
    throw replacedWorkerRetryCheckout()
  }
  const { scope, managedWorktree } = await lookup()
  assertWorkerRetryCheckout(store, checkout)
  if (
    scope.id !== checkout.worktreeId ||
    managedWorktree?.instanceId !== checkout.instanceId ||
    managedWorktree.removing ||
    getWorktreeExecutionHostId(managedWorktree, scope.repo ?? undefined) !== LOCAL_EXECUTION_HOST_ID
  ) {
    throw replacedWorkerRetryCheckout()
  }
  // Target preparation has effects; run it only for the verified registration.
  triggerTerminalSpawnPushTargetMaterialization(
    scope.path,
    managedWorktree.pushTarget,
    scope.repo,
    store,
    managedWorktree.repoId,
    scope.id
  )
  return scope
}

export function guardWorkerRetryTerminal(
  store: RuntimeStore | null | undefined,
  opts: TerminalCreateOptions
): TerminalCreateOptions {
  const checkout = opts.workerRetryCheckout
  if (!checkout) {
    return opts
  }
  const assertCurrent = () => assertWorkerRetryCheckout(store, checkout)
  assertCurrent()
  return {
    ...opts,
    onPtySpawnDispatched: (launch) => {
      assertCurrent()
      opts.onPtySpawnDispatched?.(launch)
    },
    onBeforeProviderSpawn: () => {
      opts.onBeforeProviderSpawn?.()
      assertCurrent()
    }
  }
}
