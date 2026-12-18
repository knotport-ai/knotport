import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import type { RateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { ResourceTelemetrySnapshot } from '../../../../shared/orchestration/resource-telemetry'
import { ResourcesSnapshot } from '../../../../shared/orchestration/resources-snapshot'
import { ProviderLimitLedger } from '../../../providers/failover/provider-limit-ledger'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import { OrchestrationDb } from '../db/orchestration-db'
import { workerAgentPool } from '../workers/agent-slots/worker-agent-slots-runtime'
import { readPoolResources, type PoolRuntime } from './pool-resources'
import { providerReadiness, readResourcesSnapshot } from './resources-snapshot'

const NOW = 1_800_000_000_000

const nativeSample: ResourceTelemetrySnapshot = {
  v: 1,
  seq: 7,
  sampledAtMs: NOW - 400,
  stale: false,
  source: 'native',
  host: {
    cpuBusyPct: 31,
    foregroundHeadroomPct: 64,
    ramUsedMiB: 9000,
    ramTotalMiB: 16_384,
    swapUsedMiB: 120,
    memoryPressure: 'warning',
    diskFreeGiB: 80,
    diskTotalGiB: 500
  },
  power: {
    source: 'battery',
    chargePct: 55,
    remainingMinutes: 180,
    lowPowerMode: false,
    thermal: 'fair',
    policyMode: 'battery-eco'
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: usage() reads only provider entries.
const rates = {
  claude: { provider: 'claude', session: { usedPercent: 41.6 } },
  codex: { provider: 'codex', weekly: { usedPercent: 99.7 } },
  gemini: null
} as unknown as RateLimitState

function ledgerFixture() {
  const ledger = new ProviderLimitLedger(() => NOW)
  ledger.record('codex', 'quota', NOW + 3_600_000)
  ledger.record('gemini', 'throttle')
  ledger.switched('codex')
  return ledger
}

const dbs: OrchestrationDb[] = []
afterEach(() => {
  for (const db of dbs.splice(0)) {
    db.close()
  }
})

function poolRuntime(settings = { maxConcurrentWorkers: 4, maxConcurrentWorkersPerAgent: 2 }) {
  const db = new OrchestrationDb(':memory:')
  dbs.push(db)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the pool reads only settings.
  const store = { getSettings: () => settings } as unknown as RuntimeStore
  const runtime: PoolRuntime = {
    getOrchestrationDb: () => db,
    requireStore: () => store,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the snapshot reads only getState.
    getUsageRateLimits: () => ({ getState: async () => rates }) as never
  }
  return { db, runtime }
}

async function admit(db: OrchestrationDb, runtime: PoolRuntime, agents: string[]) {
  const run = db.createRun({
    objective: 'Measure slots',
    coordinatorHandle: 'term_owner',
    coordinatorPaneKey: null
  })
  for (const agent of agents) {
    const task = db.createTask({ runId: run.id, spec: `Run ${agent}` })
    const { id } = db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: `term_${task.id}`,
      creator: { kind: 'system' },
      maxDepth: 5
    })
    db.db
      .prepare(
        "INSERT INTO worker_dispatches (dispatch_id,state,start_options) VALUES (?, 'starting', ?)"
      )
      .run(id, JSON.stringify({ agent }))
    await workerAgentPool(runtime).slots.wait(agent, id, new AbortController().signal)
  }
}

describe('providerReadiness', () => {
  it('joins usage readings with ledger cooldowns, by name', () => {
    expect(providerReadiness(rates, ledgerFixture())).toEqual([
      { name: 'claude', usedPercent: 42, ready: true, cooldown: null },
      {
        name: 'codex',
        usedPercent: 100,
        ready: false,
        cooldown: { reason: 'quota', until: NOW + 3_600_000, resetsAt: NOW + 3_600_000 }
      },
      {
        name: 'gemini',
        usedPercent: null,
        ready: false,
        cooldown: { reason: 'throttle', until: NOW + 5 * 60_000, resetsAt: null }
      }
    ])
    expect(providerReadiness(null, new ProviderLimitLedger(() => NOW))).toEqual([])
  })
})

describe('readResourcesSnapshot', () => {
  it('reports the same governor, slot and quota numbers the Tasks page schedule frame carries', async () => {
    const { db, runtime } = poolRuntime()
    await admit(db, runtime, ['claude', 'claude', 'codex'])
    const frame = await readPoolResources(runtime, ['claude', 'codex', 'gemini'])
    const snapshot = await readResourcesSnapshot(runtime, {
      telemetry: async () => nativeSample,
      workspace: tmpdir(),
      ledger: ledgerFixture(),
      clock: () => NOW
    })
    expect(ResourcesSnapshot.parse(snapshot)).toEqual(snapshot)
    expect(snapshot.timestamp).toBe(NOW)
    expect(snapshot.host).toMatchObject({
      ...nativeSample.host,
      source: 'native',
      stale: false,
      sampledAtMs: nativeSample.sampledAtMs
    })
    expect(snapshot.power).toEqual(nativeSample.power)
    expect(snapshot.recentFailover).toEqual({ from: 'codex', at: NOW })

    const slots = snapshot.slots
    expect(slots).not.toBeNull()
    expect(slots?.targetSlots).toBe(frame.capacity)
    expect(slots?.governor).toEqual(frame.governor)
    expect(slots?.perAgentCap).toBe(frame.accountCap)
    expect(slots).toMatchObject({
      targetSlots: 4,
      maxActiveWorkers: 4,
      activeWorkers: 3,
      available: 1,
      perAgentCap: 2,
      queueDepth: 0,
      agents: [
        { name: 'claude', running: 2, available: 0 },
        { name: 'codex', running: 1, available: 1 }
      ]
    })
    const running = new Map(slots?.agents.map(({ name, running }) => [name, running]))
    for (const slot of frame.slots) {
      expect(running.get(slot.name) ?? 0).toBe(slot.running)
    }
    const used = new Map(snapshot.providers.map(({ name, usedPercent }) => [name, usedPercent]))
    for (const quota of frame.quotas) {
      expect(used.get(quota.name)).toBe(quota.usedPercent)
    }
  })

  it('falls back without the native sampler and without a worker pool, and never throws', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a host without orchestration fails the pool read.
    const headless = {
      getOrchestrationDb: () => {
        throw new Error('Orchestration is not ready')
      },
      requireStore: () => null
    } as unknown as PoolRuntime
    const silent = await readResourcesSnapshot(headless, {
      telemetry: () => new Promise<never>(() => undefined),
      workspace: tmpdir(),
      ledger: new ProviderLimitLedger(() => NOW),
      telemetryTimeoutMs: 20
    })
    const failing = await readResourcesSnapshot(headless, {
      telemetry: async () => {
        throw new Error('socket refused')
      },
      workspace: '/path/that/does/not/exist',
      ledger: new ProviderLimitLedger(() => NOW)
    })
    for (const snapshot of [silent, failing]) {
      expect(ResourcesSnapshot.parse(snapshot)).toEqual(snapshot)
      expect(snapshot.host.source).toBe('fallback')
      expect(snapshot.host.cpuBusyPct).toBeNull()
      expect(snapshot.power.policyMode).toBe('unknown')
      expect(snapshot.slots).toBeNull()
      expect(snapshot.providers).toEqual([])
      expect(snapshot.recentFailover).toBeNull()
    }
    expect(silent.host.diskFreeGiB).not.toBeNull()
    expect(failing.host.diskFreeGiB).toBeNull()
  })
})
