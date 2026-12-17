import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LeaseClient } from './lease-client'
import { ShadowSupervisor } from './shadow-supervisor'

const binary = process.env.KNOTPORT_TEST_LEASE_DAEMON

it.runIf(process.platform === 'darwin' && binary)(
  'supervises the native endpoint across a daemon crash without launching workers',
  async () => {
    if (!binary) {
      throw new Error('Missing test daemon')
    }
    const profile = await mkdtemp('/tmp/kp-lease-')
    const path = join(profile, 'private', 'socket')
    const start = () =>
      spawn(binary, ['resources', '--socket', path, '--lease-dir', join(profile, 'leases')], {
        stdio: 'ignore'
      })
    const controller = new AbortController()
    let daemon = start()
    const stop = async () => {
      if (daemon.exitCode !== null || daemon.signalCode !== null) {
        return
      }
      const closed = once(daemon, 'exit')
      daemon.kill('SIGKILL')
      await closed
    }
    const client = new LeaseClient(profile, controller.signal, async (_, signal) => {
      const socket = createConnection({ path, signal })
      await once(socket, 'connect')
      return socket
    })
    const expected = {
      owner: 'dispatch',
      resource: 'test-workspace',
      task: 'task',
      kind: 'worker',
      metadata: {}
    }
    const supervisor = new ShadowSupervisor(
      async () => [
        { ...expected, id: 'worker', slot: 'worker', pid: process.pid },
        { ...expected, id: 'chat', slot: 'chat', pid: null }
      ],
      client
    )
    try {
      await vi.waitFor(async () => expect((await stat(path)).isSocket()).toBe(true))
      const running = supervisor.run(controller.signal)
      await vi.waitFor(
        () =>
          expect(supervisor.health).toMatchObject({
            active: 1,
            ambiguous: 1,
            cursor: 2,
            connection: 'live'
          }),
        { timeout: 4000 }
      )
      const before = await client.list(['worker', 'chat'])
      await stop()
      await vi.waitFor(() => expect(supervisor.health.connection).toBe('reconnecting'))
      daemon = start()
      await vi.waitFor(
        () =>
          expect(supervisor.health).toMatchObject({
            active: 1,
            ambiguous: 1,
            cursor: 4,
            connection: 'live',
            resynced: false
          }),
        { timeout: 4000 }
      )
      const after = await client.list(['worker', 'chat'])
      expect(after.ledgerId).toBe(before.ledgerId)
      expect(after.leases.size).toBe(2)
      expect(after.leases.get('worker')?.generation).toBe(before.leases.get('worker')?.generation)
      controller.abort()
      await running
    } finally {
      controller.abort()
      await stop()
      await rm(profile, { recursive: true, force: true })
    }
  },
  12000
)
