import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebSocket } from 'ws'
import { RemoteRuntimeServerHeartbeat } from './remote-runtime-server-heartbeat'

function silentSocket(): WebSocket & { terminate: ReturnType<typeof vi.fn> } {
  return { ping: vi.fn(), terminate: vi.fn() } as unknown as WebSocket & {
    terminate: ReturnType<typeof vi.fn>
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('RemoteRuntimeServerHeartbeat', () => {
  it('reaps a silent client after three probes but never the local desktop window', () => {
    vi.useFakeTimers()
    const heartbeat = new RemoteRuntimeServerHeartbeat(1_000)
    const remote = silentSocket()
    const localDesktop = silentSocket()
    heartbeat.tolerateMissedProbes(localDesktop)
    // A terminated socket leaves the client list, as its close handler does.
    const clients = new Set([remote, localDesktop])
    remote.terminate.mockImplementation(() => clients.delete(remote))
    heartbeat.start(() => clients)

    vi.advanceTimersByTime(10_000)
    heartbeat.stop()

    expect(remote.terminate).toHaveBeenCalledTimes(1)
    expect(localDesktop.terminate).not.toHaveBeenCalled()
  })
})
