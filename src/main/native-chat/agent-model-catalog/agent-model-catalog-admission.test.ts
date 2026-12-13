import { describe, expect, it } from 'vitest'
import { AgentModelCatalogAdmission } from './agent-model-catalog-admission'
import { prewarmAgentModelCatalog } from './agent-model-catalog-prewarm'
import type { AgentModelCatalogServiceDeps } from './agent-model-catalog-service-contract'

describe('AgentModelCatalogAdmission', () => {
  it('admits 5 distinct accounts concurrently and orders queued waiters by priority', async () => {
    const admission = new AgentModelCatalogAdmission()
    const releases: (() => void)[] = []
    for (const agent of ['claude', 'codex', 'antigravity', 'opencode', 'omp']) {
      releases.push(await admission.forAccount(agent).acquire(0))
    }

    const acquired: string[] = []
    const low = admission
      .forAccount('low-priority')
      .acquire(10)
      .then((release) => {
        acquired.push('low')
        return release
      })
    const high = admission
      .forAccount('high-priority')
      .acquire(1)
      .then((release) => {
        acquired.push('high')
        return release
      })

    // Let both waiters advance past their per-account semaphore onto the shared startup semaphore.
    await Promise.resolve()
    releases[0]()
    const highRelease = await high
    expect(acquired).toEqual(['high'])

    highRelease()
    const lowRelease = await low
    expect(acquired).toEqual(['high', 'low'])

    lowRelease()
    for (const release of releases.slice(1)) {
      release()
    }
  })
})

describe('prewarmAgentModelCatalog', () => {
  it('prewarms up to 4 used agents in parallel while skipping unused and on-demand agents', async () => {
    let active = 0
    let maxActive = 0
    const probed: string[] = []
    const resolvers: (() => void)[] = []

    const probe = async () => ({ models: [] })
    const deps = {
      probes: {
        claude: probe,
        codex: probe,
        antigravity: probe,
        opencode: probe,
        omp: probe,
        unused: probe,
        onDemand: probe
      },
      listsOnDemand: new Set(['onDemand']),
      store: { hasEntryForAgent: (agent: string) => ['claude', 'codex'].includes(agent) },
      hasChatRecords: (agent: string) => ['antigravity', 'opencode', 'omp'].includes(agent)
    } as unknown as AgentModelCatalogServiceDeps

    const pending = prewarmAgentModelCatalog(
      deps,
      new AbortController().signal,
      async ({ agent }) => {
        probed.push(agent)
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
        active--
        return { origin: 'unknown' }
      }
    )

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(maxActive).toBe(4)
    expect(probed).not.toContain('unused')
    expect(probed).not.toContain('onDemand')

    while (resolvers.length > 0) {
      resolvers.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await pending
    expect(probed).toEqual(['claude', 'codex', 'antigravity', 'opencode', 'omp'])
  })
})
