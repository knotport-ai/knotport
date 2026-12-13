import { afterEach, expect, it, vi } from 'vitest'
import {
  agentPickerAcquisitionDiagnostics,
  observeAgentPickerAcquisition,
  prioritizeAgentPickerAcquisition,
  retryAgentPickerCatalog
} from './agent-launch-picker-acquisition'
import {
  clearWarmAgentPickerCatalogCacheForTests,
  readWarmAgentPickerCatalog,
  WARM_AGENT_PICKER_CATALOG_MAX_ENTRIES,
  WARM_AGENT_PICKER_CATALOG_TTL_MS,
  warmAgentPickerCatalogCacheSizeForTests,
  writeWarmAgentPickerCatalog
} from './agent-picker-warm-catalog-cache'
import { agentPickerModels } from '../../../../shared/agent-launch/picker/agent-launch-picker-catalog'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'

afterEach(() => {
  clearWarmAgentPickerCatalogCacheForTests()
})

const makeEntry = (agent: TuiAgent): AgentPickerEntry => ({
  agent,
  label: agent,
  rows: [],
  surfaces: ['chat'],
  defaultSurface: 'chat',
  terminal: { options: {} },
  structured: { options: {} },
  catalog: { origin: 'unknown' }
})
const ENTRY = makeEntry('antigravity')
const catalog = (
  id: string,
  extra: Partial<Exclude<AgentPickerEntry['catalog'], { origin: 'unknown' }>> = {}
): AgentPickerEntry['catalog'] => ({
  origin: 'probe',
  fetchedAt: 0,
  models: [{ id, label: id, isDefault: true, efforts: [] }],
  ...extra
})
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

it('keeps the verified rows through a failed relist and rejects an old account answer', async () => {
  const codex = makeEntry('codex')
  const stale = Promise.withResolvers<AgentPickerEntry['catalog']>()
  let scope = 'local/account-one'
  let invalidate = () => {}
  let displayed = [codex]
  let rejectRelist = false
  let reads = 0
  const scoped = () => ({ exact: scope, keepStale: true })
  const rows = () =>
    displayed[0].catalog.origin === 'unknown' ? [] : displayed[0].catalog.models.map((r) => r.id)

  writeWarmAgentPickerCatalog(scoped(), catalog('first-account', { verified: true }), 1)
  const stop = observeAgentPickerAcquisition(
    'verified-codex',
    [codex],
    {
      catalogContext: () => scope,
      cacheScope: scoped,
      subscribeInvalidation: (listener) => {
        invalidate = listener
        return () => {}
      },
      catalog: async () => {
        if (++reads === 1) {
          return stale.promise
        }
        if (rejectRelist) {
          throw new Error('fixture probe failed')
        }
        return catalog('second-account', { verified: true })
      },
      support: async () => undefined
    },
    { publish: (next) => (displayed = next), selected: () => 'codex' }
  )
  try {
    expect(rows()).toEqual(['first-account'])
    scope = 'environment/second-account'
    invalidate()
    expect(rows()).toEqual([])
    await settle()
    expect(rows()).toEqual(['second-account'])
    stale.resolve(catalog('obsolete', { verified: true }))
    await settle()
    expect(rows()).toEqual(['second-account'])
    rejectRelist = true
    retryAgentPickerCatalog('verified-codex', 'codex', true)
    await settle()
    expect(rows()).toEqual(['second-account'])
  } finally {
    stop()
  }
})

it('a Refresh of a settled catalog shows what the listing it started found', async () => {
  // As the host answers: a read that doesn't wait gets the saved catalog while the relist runs.
  let listed = catalog('before-refresh')
  let shown: AgentPickerEntry[] = []
  const stop = observeAgentPickerAcquisition(
    'refresh-settled',
    [ENTRY],
    {
      catalog: async (_entry, waitForListing, _signal, relist = false) => {
        const saved = listed
        if (relist) {
          listed = catalog('after-refresh')
        }
        return waitForListing ? listed : saved
      },
      support: async () => undefined
    },
    { publish: (entries) => (shown = entries), selected: () => 'antigravity' }
  )
  await settle()
  expect(shown[0].catalogRead).toBe('settled')
  retryAgentPickerCatalog('refresh-settled', 'antigravity', true)
  await settle()
  expect(shown[0].catalog.origin !== 'unknown' && shown[0].catalog.models[0].id).toBe(
    'after-refresh'
  )
  expect(shown[0].catalogRead).toBe('settled')
  stop()
})

it('serves warm-cached catalogs on reopen and cross-chat host switches with zero duplicate RPCs, and invalidates on subscribeInvalidation or relist', async () => {
  let invalidate: (() => void) | undefined
  let version = 1
  const catalogRead = vi.fn(async (entry: AgentPickerEntry) =>
    catalog(`${entry.agent}-v${version}`, {
      listingNamesConfiguredModel: true,
      defaultHoldsInEveryWorkspace: true
    })
  )
  const scopeFor = (worktree: string) => (entry: AgentPickerEntry) => ({
    exact: `wt:${worktree}:${entry.agent}`,
    host: `host:local:${entry.agent}`
  })

  let shown: AgentPickerEntry[] = []
  const stopFirst = observeAgentPickerAcquisition(
    'chat-a',
    [makeEntry('claude'), makeEntry('codex')],
    {
      catalog: catalogRead,
      cacheScope: scopeFor('wt-1'),
      subscribeInvalidation: (listener) => {
        invalidate = listener
        return () => {
          invalidate = undefined
        }
      },
      support: async () => undefined
    },
    { publish: (entries) => (shown = entries), selected: () => 'claude' }
  )
  await settle()
  expect(catalogRead).toHaveBeenCalledTimes(2)
  expect(shown.every((entry) => entry.catalogRead === 'settled')).toBe(true)
  stopFirst()
  expect(agentPickerAcquisitionDiagnostics()).toEqual([])

  // Reopening on another chat/worktree on the same host hits the warm cache synchronously with 0 RPCs.
  let reopened: AgentPickerEntry[] = []
  const stopSecond = observeAgentPickerAcquisition(
    'chat-b',
    [makeEntry('claude'), makeEntry('codex')],
    {
      catalog: catalogRead,
      cacheScope: scopeFor('wt-2'),
      subscribeInvalidation: (listener) => {
        invalidate = listener
        return () => {
          invalidate = undefined
        }
      },
      support: async () => undefined
    },
    { publish: (entries) => (reopened = entries), selected: () => 'codex' }
  )
  expect(reopened.every((entry) => entry.catalogRead === 'settled')).toBe(true)
  expect(reopened[0].catalog.origin !== 'unknown' && reopened[0].catalog.models[0].id).toBe(
    'claude-v1'
  )
  await settle()
  expect(catalogRead).toHaveBeenCalledTimes(2)

  // Invalidation evicts the warm cache and re-fetches live catalogs.
  version = 2
  invalidate?.()
  await settle()
  expect(catalogRead).toHaveBeenCalledTimes(4)
  expect(reopened[0].catalog.origin !== 'unknown' && reopened[0].catalog.models[0].id).toBe(
    'claude-v2'
  )

  // Explicit relist also bypasses and updates the warm cache.
  version = 3
  retryAgentPickerCatalog('chat-b', 'codex', true)
  await settle()
  expect(catalogRead).toHaveBeenCalledTimes(5)
  expect(reopened[1].catalog.origin !== 'unknown' && reopened[1].catalog.models[0].id).toBe(
    'codex-v3'
  )
  stopSecond()
  expect(agentPickerAcquisitionDiagnostics()).toEqual([])
})

it('admits 6 providers in parallel and immediately admits a 7th provider when selected changes', async () => {
  const agents: TuiAgent[] = [
    'claude',
    'codex',
    'antigravity',
    'opencode',
    'cursor',
    'gemini',
    'amp'
  ]
  const started: string[] = []
  const resolvers = new Map<string, () => void>()
  let selectedAgent: TuiAgent = 'claude'

  const stop = observeAgentPickerAcquisition(
    'parallel-7',
    agents.map(makeEntry),
    {
      catalog: (entry) =>
        new Promise((resolve) => {
          started.push(entry.agent)
          resolvers.set(entry.agent, () => resolve(catalog(`${entry.agent}-live`)))
        }),
      support: async () => undefined
    },
    { publish: () => {}, selected: () => selectedAgent }
  )

  expect(started).toHaveLength(6)
  expect(started).not.toContain('amp')

  // Clicking the 7th queued provider immediately admits it without waiting for the 6 slow CLIs.
  selectedAgent = 'amp'
  prioritizeAgentPickerAcquisition('parallel-7')
  expect(started).toHaveLength(7)
  expect(started.at(-1)).toBe('amp')

  resolvers.forEach((resolve) => resolve())
  await settle()
  stop()
  expect(agentPickerAcquisitionDiagnostics()).toEqual([])
})

it('bounds warm catalog cache by LRU size and TTL and isolates workspace-specific catalogs', () => {
  const now = 1_000_000
  writeWarmAgentPickerCatalog(
    { exact: 'wt:a:opencode', host: 'host:local:opencode' },
    catalog('workspace-only', { modelsDifferByWorkspace: true }),
    now
  )
  expect(
    readWarmAgentPickerCatalog({ exact: 'wt:b:opencode', host: 'host:local:opencode' }, now)
  ).toBeUndefined()
  expect(
    readWarmAgentPickerCatalog({ exact: 'wt:a:opencode', host: 'host:local:opencode' }, now)
  ).toBeDefined()
  expect(
    readWarmAgentPickerCatalog(
      { exact: 'wt:a:opencode', host: 'host:local:opencode' },
      now + WARM_AGENT_PICKER_CATALOG_TTL_MS
    )
  ).toBeUndefined()

  for (let i = 0; i < WARM_AGENT_PICKER_CATALOG_MAX_ENTRIES + 10; i++) {
    writeWarmAgentPickerCatalog({ exact: `k-${i}` }, catalog(`m-${i}`), now + i)
  }
  expect(warmAgentPickerCatalogCacheSizeForTests()).toBe(WARM_AGENT_PICKER_CATALOG_MAX_ENTRIES)
  expect(readWarmAgentPickerCatalog({ exact: 'k-0' }, now + 50)).toBeUndefined()
  expect(
    readWarmAgentPickerCatalog(
      { exact: `k-${WARM_AGENT_PICKER_CATALOG_MAX_ENTRIES + 9}` },
      now + 50
    )
  ).toBeDefined()
})

it('renders bundled seed models while live catalog is pending instead of a blank list', () => {
  const pendingClaude: AgentPickerEntry = {
    ...makeEntry('claude'),
    catalog: { origin: 'unknown' },
    catalogRead: 'pending'
  }
  const models = agentPickerModels(pendingClaude, 'chat')
  expect(models.length).toBeGreaterThan(0)
})
