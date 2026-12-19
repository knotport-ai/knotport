import { statfs } from 'node:fs/promises'
import { telemetryMemory } from '../memory/telemetry-memory'
import { setTimeout as delay } from 'node:timers/promises'
import {
  resourcePolicyMode,
  type ResourceTelemetrySnapshot
} from '../../shared/orchestration/resource-telemetry'
import { openResourceSocket, resourceReadings } from './resource-telemetry-socket'

type Snapshot = ResourceTelemetrySnapshot
type Listener = (reading: Snapshot) => void

/** What Knotport can read without the native sampler: memory and the workspace volume. */
export async function fallbackResourceSample(workspace: string): Promise<Snapshot> {
  const volume = await statfs(workspace).catch(() => null)
  const memory = await telemetryMemory()
  return {
    v: 1,
    seq: 0,
    source: 'fallback',
    sampledAtMs: Date.now(),
    stale: !volume,
    host: {
      cpuBusyPct: null,
      foregroundHeadroomPct: null,
      ...memory,
      swapUsedMiB: null,
      memoryPressure: 'unknown',
      diskFreeGiB: volume ? (volume.bavail * volume.bsize) / 2 ** 30 : null,
      diskTotalGiB: volume ? (volume.blocks * volume.bsize) / 2 ** 30 : null
    },
    power: {
      source: 'unknown',
      chargePct: null,
      remainingMinutes: null,
      lowPowerMode: null,
      thermal: 'unknown',
      policyMode: 'unknown'
    }
  }
}

let sequence = 0
export class ResourceTelemetryClient {
  private readonly listeners = new Set<Listener>()
  private latest?: Snapshot
  private controller?: AbortController

  constructor(
    private readonly profile: string,
    private readonly workspace: string,
    private readonly open = openResourceSocket
  ) {}

  subscribe(listener: Listener, active = true): () => void {
    this.listeners.add(listener)
    if (!this.controller) {
      const controller = new AbortController()
      this.controller = controller
      void this.run(controller.signal, active)
    }
    if (this.latest) {
      listener(this.current(this.latest))
    }
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        this.controller?.abort()
        this.controller = undefined
        this.latest = undefined
      }
    }
  }

  async snapshot(): Promise<Snapshot> {
    if (this.latest) {
      return this.current(this.latest)
    }
    return new Promise((resolve) => {
      const stop = this.subscribe((reading) => {
        stop()
        resolve(reading)
      }, false)
    })
  }

  private current(sample: Snapshot): Snapshot {
    return Date.now() - sample.sampledAtMs > 3000 ? { ...sample, stale: true } : sample
  }

  private publish(sample: Snapshot): void {
    this.latest = { ...this.current(sample), seq: ++sequence }
    for (const listener of this.listeners) {
      listener(this.latest)
    }
  }

  private async run(signal: AbortSignal, active: boolean): Promise<void> {
    let backoff = 500
    let instance = -1
    let cursor = 0
    while (!signal.aborted) {
      try {
        const socket = await this.open(this.profile, signal)
        if (socket) {
          for await (const reading of resourceReadings(socket, this.workspace, active)) {
            if (signal.aborted) {
              return
            }
            // A reconnect replays the latest slot, while a new process starts again at one.
            const { sleeping, power, startedAtMs, ...rest } = reading
            if (instance === startedAtMs && reading.seq <= cursor) {
              continue
            }
            instance = startedAtMs
            cursor = reading.seq
            this.publish({
              ...rest,
              source: 'native',
              power: { ...power, policyMode: resourcePolicyMode(power, sleeping) }
            })
            backoff = 500
          }
        } else {
          backoff = 1000
        }
      } catch {
        // Unsupported binaries, malformed streams and timeouts share the reconnect path.
      }
      if (signal.aborted) {
        return
      }
      if (this.latest?.source === 'native' && !this.latest.stale) {
        this.publish({ ...this.latest, stale: true })
      } else {
        const reading = await fallbackResourceSample(this.workspace)
        if (signal.aborted) {
          return
        }
        this.publish(reading)
      }
      await delay(backoff, undefined, { signal }).catch(() => undefined)
      backoff = Math.min(5000, backoff * 2)
    }
  }
}
