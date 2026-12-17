import { afterEach, expect, it, vi } from 'vitest'
import type { Store } from '../../../../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { OrchestrationDb } from '../../db/orchestration-db'
import { readScheduleSource } from '../../db/schedule-source'
import { installScheduleScanner } from './install'
import { generateScan } from './generation'

vi.mock('./generation', () => ({ generateScan: vi.fn() }))
afterEach(() => vi.useRealTimers())

it('scans paged open bot items before any view mounts, then only a changed item on notification', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  const items = Array.from({ length: 69 }, (_, i) => ({
    number: i + 1,
    lastActivityAt: 100 - i,
    uid: `id-${i}`,
    owner: { botId: 'chief' },
    title: `Item ${i}`,
    description: 'Analyze changes',
    status: 'planned',
    doneMeans: 'Reviewed',
    links: [{ kind: 'pr', ref: 'sample/reports#3' }]
  }))
  const list = vi.fn(async ({ cursor, limit }: { cursor?: { number: number }; limit: number }) => {
    const start = cursor?.number ?? 0
    return { items: items.slice(start, start + limit) }
  })
  const off = vi.fn()
  let notify: ((event: { type: 'botsChanged'; kinds: ['items'] }) => void) | undefined
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Only item, database and change ports are installed for this isolated host.
  const runtime = {
    getOrchestrationDb: () => db,
    getExistingOrchestrationDb: () => db,
    getUsageRateLimits: () => null,
    onBotsWritten: () => off,
    onClientEvent: (handler: typeof notify) => {
      notify = handler
      return off
    },
    bots: { enabled: () => true, list: () => [{ id: 'chief' }] },
    botItems: { existingStore: async () => ({ list }), views: async (rows: unknown[]) => rows }
  } as unknown as KnotportRuntimeService
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Settings are not consulted by the scripted transport.
  const store = { onSettingsChanged: () => off } as unknown as Store
  const seen: string[] = []
  vi.mocked(generateScan).mockImplementation(async (_runtime, _store, prompt) => {
    const inputs: { title: string; links: string[] }[] = JSON.parse(prompt.split('\n').at(-1)!)
    const rows = inputs.map(({ title, links }, index) => {
      expect(links[0]).toBe('sample/reports#3')
      seen.push(title)
      return {
        index,
        quadrant: 1,
        x: 0.9,
        y: 0.9,
        after: [],
        modules: [],
        tier: 'L1',
        minutes: 30,
        rationale: 'Next step.'
      }
    })
    return { model: 'codex/test', raw: JSON.stringify(rows) }
  })
  const dispose = installScheduleScanner(runtime, store)
  try {
    await vi.advanceTimersByTimeAsync(60000)
    expect(list).toHaveBeenCalledTimes(2)
    expect(seen).toEqual(items.map((item) => item.title))
    const key = 'knotport:item:local:chief:id-4'
    expect(readScheduleSource(db, [key]).scans.get(key)?.placement.minutes).toBe(30)
    items[4].title = 'Updated'
    seen.length = 0
    notify?.({ type: 'botsChanged', kinds: ['items'] })
    await vi.advanceTimersByTimeAsync(10000)
    expect(seen).toEqual(['Updated'])
  } finally {
    dispose()
    db.close()
  }
  expect(off).toHaveBeenCalledTimes(3)
})
