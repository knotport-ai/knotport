import { expect, it, vi } from 'vitest'
import { runtimeApi } from './runtime-bridge'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  send: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn()
}))
vi.mock('electron', () => ({ ipcRenderer: ipc }))

it('forwards the typed read and subscription through the existing runtime channels', async () => {
  const params = { worktreeId: 'desktop-workspace' }
  const callback = vi.fn()
  await runtimeApi.resourceTelemetrySnapshot(params)
  expect(ipc.invoke).toHaveBeenCalledWith('runtime:call', {
    method: 'orchestration.resourceTelemetrySnapshot',
    params
  })
  const handle = await runtimeApi.resourceTelemetrySubscribe(callback, params)
  const [channel, listener] = ipc.on.mock.calls[0]
  const { subscriptionId } = ipc.invoke.mock.calls[1][1]
  expect(ipc.invoke).toHaveBeenCalledWith('runtime:subscribe', {
    subscriptionId,
    method: 'orchestration.resourceTelemetrySubscribe',
    params
  })
  expect(channel).toBe(`runtime:subscription:${subscriptionId}`)
  const response = { id: subscriptionId, ok: true, result: { seq: 1 } }
  listener({}, response)
  expect(callback).toHaveBeenCalledWith(response)
  handle.unsubscribe()
  expect(ipc.removeListener).toHaveBeenCalledWith(channel, listener)
  expect(ipc.send).toHaveBeenCalledWith('runtime:unsubscribe', { subscriptionId })
})
