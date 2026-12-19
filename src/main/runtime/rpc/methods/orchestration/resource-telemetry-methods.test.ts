import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import type { RpcContext } from '../../core'
import { RESOURCE_TELEMETRY_METHODS } from './resource-telemetry-methods'

vi.mock('../../../../native-backend/resource-telemetry-socket', () => ({
  openResourceSocket: async () => null
}))
vi.mock('../../../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => tmpdir()
}))

it('limits both operations to the local desktop and accepts no renderer path', async () => {
  for (const method of RESOURCE_TELEMETRY_METHODS) {
    if (method.name === 'orchestration.resourcesSnapshot') {
      continue
    }
    expect(method.params.safeParse({ workspace: '/' }).success).toBe(false)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the transport guard runs before runtime access.
    const ctx = { caller: { kind: 'local-cli' } } as RpcContext
    await expect(method.handler({}, ctx, vi.fn())).rejects.toThrow('local desktop')
  }
})

it('resolves the local workspace, shares a sample and releases the stream on abort', async () => {
  const controller = new AbortController()
  const cleanups = new Map<string, () => void>()
  const resolveManagedTerminalWorkspaceTarget = vi.fn(async () => ({
    scope: { path: tmpdir(), connectionId: null }
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only workspace lookup and cleanup are used by these handlers.
  const ctx = {
    caller: { kind: 'desktop' },
    signal: controller.signal,
    runtime: {
      resolveManagedTerminalWorkspaceTarget,
      registerSubscriptionCleanup: (key: string, fn: () => void) => cleanups.set(key, fn),
      cleanupSubscription: (key: string) => {
        cleanups.get(key)?.()
        cleanups.delete(key)
      }
    }
  } as unknown as RpcContext
  const params = { worktreeId: 'local-workspace' }
  const emit = vi.fn()
  const [, snapshot, subscribe] = RESOURCE_TELEMETRY_METHODS
  if (
    snapshot.name !== 'orchestration.resourceTelemetrySnapshot' ||
    subscribe.name !== 'orchestration.resourceTelemetrySubscribe'
  ) {
    throw new Error('Missing telemetry methods')
  }
  const closed = subscribe.handler(params, ctx, emit)
  await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1))
  expect(resolveManagedTerminalWorkspaceTarget).toHaveBeenCalledWith(
    'id:local-workspace',
    'local',
    false
  )
  const current = await snapshot.handler(params, ctx)
  expect(current.source).toBe('fallback')
  expect(emit).toHaveBeenCalledWith(current)
  controller.abort()
  await closed
  expect(cleanups.size).toBe(0)
})
