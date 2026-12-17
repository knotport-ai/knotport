import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createConnection, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import {
  resourcePolicyMode,
  type ResourceTelemetrySnapshot
} from '../../shared/orchestration/resource-telemetry'
import { ResourceTelemetryClient } from './resource-telemetry'
import { resourceReadings, type ResourceReading } from './resource-telemetry-socket'

const power: ResourceReading['power'] = {
  source: 'ac',
  chargePct: 80,
  remainingMinutes: null,
  lowPowerMode: false,
  thermal: 'nominal'
}
const hello = '{"v":1,"capability":"resourceTelemetry"}\n'
function frame(seq: number): string {
  const reading: ResourceReading = {
    v: 1,
    seq,
    sampledAtMs: Date.now(),
    startedAtMs: seq === 1 ? 2 : 1,
    stale: false,
    sleeping: false,
    host: {
      cpuBusyPct: seq,
      foregroundHeadroomPct: 70,
      ramUsedMiB: 1000,
      ramTotalMiB: 2000,
      swapUsedMiB: 0,
      memoryPressure: 'normal',
      diskFreeGiB: 40,
      diskTotalGiB: 200
    },
    power
  }
  return `${JSON.stringify(reading)}\n`
}

it('maps observed power and sleep states without changing execution', () => {
  const battery = { ...power, source: 'battery' } as const
  expect(resourcePolicyMode(power, false)).toBe('ac-full')
  expect(resourcePolicyMode({ ...power, lowPowerMode: true }, false)).toBe('battery-low')
  expect(resourcePolicyMode({ ...power, thermal: 'serious' }, false)).toBe('battery-low')
  expect(resourcePolicyMode({ ...battery, chargePct: 21, remainingMinutes: 20 }, false)).toBe(
    'battery-eco'
  )
  expect(resourcePolicyMode({ ...battery, chargePct: 20 }, false)).toBe('battery-low')
  expect(resourcePolicyMode({ ...battery, remainingMinutes: 19 }, false)).toBe('battery-low')
  expect(resourcePolicyMode({ ...power, source: 'unknown' }, false)).toBe('unknown')
  expect(resourcePolicyMode({ ...battery, chargePct: null }, false)).toBe('unknown')
  expect(resourcePolicyMode(power, true)).toBe('sleep-paused')
})

it('returns an explicit fallback with real RAM and disk when the binary is absent', async () => {
  const client = new ResourceTelemetryClient('test', tmpdir(), async () => null)
  const snapshot = await client.snapshot()
  expect(snapshot).toMatchObject({
    source: 'fallback',
    stale: false,
    power: { policyMode: 'unknown', chargePct: null },
    host: { cpuBusyPct: null, memoryPressure: 'unknown' }
  })
  expect(snapshot.host.ramTotalMiB).toBeGreaterThan(0)
  expect(snapshot.host.diskTotalGiB).toBeGreaterThan(0)
})

async function endpoint(serve: (socket: Socket) => void) {
  const root = mkdtempSync('/tmp/kp-r-')
  const path = join(root, 'socket')
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', () => serve(socket))
  })
  server.listen(path)
  await once(server, 'listening')
  onTestFinished(() => {
    server.close()
    rmSync(root, { recursive: true, force: true })
  })
  return path
}

it.skipIf(process.platform === 'win32')(
  'coalesces bursts, marks disconnect stale and resumes after daemon sequence reset',
  async () => {
    let connections = 0
    const path = await endpoint((socket) => {
      connections++
      socket.write(hello.slice(0, 9))
      socket.write(hello.slice(9))
      if (connections === 1) {
        socket.end([frame(4), frame(9), frame(8), frame(9)].join(''))
      } else {
        socket.write(frame(1))
      }
    })
    const client = new ResourceTelemetryClient('test', tmpdir(), async (_, signal) =>
      createConnection({ path, signal })
    )
    const events: ResourceTelemetrySnapshot[] = []
    const stop = client.subscribe((event) => events.push(event))
    onTestFinished(stop)
    await vi.waitFor(() => expect(events.length).toBeGreaterThanOrEqual(3), { timeout: 3500 })
    const [first, stale, resumed] = events
    expect(first).toMatchObject({
      source: 'native',
      host: { cpuBusyPct: 9 },
      power: { policyMode: 'ac-full' }
    })
    expect(stale).toMatchObject({ stale: true, sampledAtMs: first.sampledAtMs })
    expect(resumed).toMatchObject({ stale: false, host: { cpuBusyPct: 1 } })
    expect(first.seq).toBeLessThan(stale.seq)
    expect(stale.seq).toBeLessThan(resumed.seq)
    expect(await client.snapshot()).toEqual(resumed)
    expect(connections).toBe(2)
  }
)

it.skipIf(process.platform === 'win32')('rejects incompatible or oversized replies', async () => {
  for (const response of ['{"v":2,"capability":"resourceTelemetry"}\n', 'x'.repeat(256 * 1024)]) {
    const path = await endpoint((socket) => socket.end(response))
    const readings = resourceReadings(createConnection(path), tmpdir(), true)
    await expect(readings.next()).rejects.toThrow()
  }
})

it.skipIf(process.platform === 'win32')(
  'marks a paused stream stale even while duplicates arrive',
  async () => {
    const path = await endpoint((socket) => {
      const initial = frame(7)
      socket.write(`${hello}${initial}`)
      const timer = setInterval(() => socket.write(initial), 200)
      socket.on('close', () => clearInterval(timer))
    })
    const client = new ResourceTelemetryClient('test', tmpdir(), async (_, signal) =>
      createConnection({ path, signal })
    )
    const events: ResourceTelemetrySnapshot[] = []
    const stop = client.subscribe((value) => events.push(value))
    onTestFinished(stop)
    await vi.waitFor(() => expect(events[1]?.stale).toBe(true), { timeout: 5500 })
    expect(events[1].sampledAtMs).toEqual(events[0].sampledAtMs)
  }
)
