import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  getRustDaemonDiagnostics,
  isRustDaemonRunning,
  requestRustDaemon,
  resetRustDaemonClientForTests,
  shutdownRustDaemonClient
} from './rust-daemon-client'
import { requestRustDaemonHealth } from './rust-daemon-rpc'

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('RustDaemonClient lifecycle invariants', () => {
  beforeEach(async () => {
    await resetRustDaemonClientForTests()
  })

  afterAll(async () => {
    await shutdownRustDaemonClient()
  })

  it('enforces single-flight spawn under concurrent startup requests and drains pending map', async () => {
    const responses = await Promise.all(Array.from({ length: 20 }, () => requestRustDaemonHealth()))
    expect(responses.every((res) => res?.service === 'knotportd-rs')).toBe(true)

    const diag = getRustDaemonDiagnostics()
    expect(diag.running).toBe(true)
    expect(diag.pid).toBeTypeOf('number')
    expect(diag.pendingCount).toBe(0)

    const pid = diag.pid!
    // Concurrent shutdown calls must both wait until the daemon has actually exited.
    await Promise.all([shutdownRustDaemonClient(), shutdownRustDaemonClient()])
    expect(isRustDaemonRunning()).toBe(false)
    expect(isPidAlive(pid)).toBe(false)
    expect(getRustDaemonDiagnostics().pendingCount).toBe(0)
  })

  it('cleans up pending requests on abort and recovers cleanly after unexpected daemon crash', async () => {
    const initial = await requestRustDaemonHealth()
    expect(initial?.service).toBe('knotportd-rs')
    const firstPid = getRustDaemonDiagnostics().pid!
    expect(firstPid).toBeGreaterThan(0)

    // Pre-aborted request throws AbortError without leaking a pending map entry.
    const controller = new AbortController()
    controller.abort()
    await expect(
      requestRustDaemon({ op: 'health' }, { signal: controller.signal })
    ).rejects.toThrow(/aborted/i)
    expect(getRustDaemonDiagnostics().pendingCount).toBe(0)

    // Simulate abrupt daemon crash and verify recovery spawns a clean replacement without orphans.
    process.kill(firstPid, 'SIGKILL')
    const deadline = Date.now() + 2_000
    while (isRustDaemonRunning() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(getRustDaemonDiagnostics().pendingCount).toBe(0)

    const recovered = await requestRustDaemonHealth()
    expect(recovered?.service).toBe('knotportd-rs')
    const secondPid = getRustDaemonDiagnostics().pid!
    expect(secondPid).not.toBe(firstPid)
    expect(getRustDaemonDiagnostics().pendingCount).toBe(0)

    await shutdownRustDaemonClient()
    expect(isPidAlive(firstPid)).toBe(false)
    expect(isPidAlive(secondPid)).toBe(false)
  })
})
