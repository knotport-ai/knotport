import { withLeaseHealth } from '../../../orchestration/scheduler/shadow-leases'
import { ResourceTelemetryParams } from '../../../../../shared/orchestration/resource-telemetry'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { ResourceTelemetryClient } from '../../../../native-backend/resource-telemetry'
import { getCanonicalUserDataPath } from '../../../../persistence/loading-store/user-data-path'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import type { RpcContext } from '../../core'
import {
  defineOrchestrationMethod,
  defineOrchestrationStreamingMethod
} from './access/orchestration-method-access'

function requireDesktop({ ctx }: { ctx: RpcContext }): void {
  if (ctx.caller?.kind !== 'desktop') {
    throw new OrchestrationError('owner_required', 'Resource telemetry requires the local desktop.')
  }
}

const streams = new Map<string, { client: ResourceTelemetryClient; readers: number }>()

async function target(ctx: RpcContext, worktreeId?: string): Promise<string> {
  if (!worktreeId) {
    return getCanonicalUserDataPath()
  }
  const { scope } = await ctx.runtime.resolveManagedTerminalWorkspaceTarget(
    `id:${worktreeId}`,
    LOCAL_EXECUTION_HOST_ID,
    false
  )
  if (scope.connectionId) {
    throw new Error('Resource telemetry requires a local workspace')
  }
  return scope.path
}

export const RESOURCE_TELEMETRY_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.resourceTelemetrySnapshot',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'localOnly', targets: {}, rule: requireDesktop },
    params: ResourceTelemetryParams,
    handler: async ({ worktreeId }, ctx) => {
      const path = await target(ctx, worktreeId)
      const client =
        streams.get(path)?.client ?? new ResourceTelemetryClient(getCanonicalUserDataPath(), path)
      return withLeaseHealth(ctx.runtime, await client.snapshot())
    }
  }),
  defineOrchestrationStreamingMethod({
    name: 'orchestration.resourceTelemetrySubscribe',
    permission: 'workspace',
    share: 'not-shared',
    access: { kind: 'localOnly', targets: {}, rule: requireDesktop },
    params: ResourceTelemetryParams,
    handler: async ({ worktreeId }, ctx, emit) => {
      const path = await target(ctx, worktreeId)
      const { signal, runtime, connectionId, requestId } = ctx
      if (signal?.aborted) {
        return
      }
      return new Promise<void>((resolve) => {
        const key = `resources:${crypto.randomUUID()}`
        const entry = streams.get(path) ?? {
          client: new ResourceTelemetryClient(getCanonicalUserDataPath(), path),
          readers: 0
        }
        entry.readers++
        streams.set(path, entry)
        const stop = entry.client.subscribe((sample) => emit(withLeaseHealth(runtime, sample)))
        const close = () => runtime.cleanupSubscription(key)
        runtime.registerSubscriptionCleanup(
          key,
          () => {
            stop()
            if (--entry.readers === 0) {
              streams.delete(path)
            }
            signal?.removeEventListener('abort', close)
            resolve()
          },
          connectionId,
          requestId
        )
        signal?.addEventListener('abort', close, { once: true })
        if (signal?.aborted) {
          close()
        }
      })
    }
  })
]
