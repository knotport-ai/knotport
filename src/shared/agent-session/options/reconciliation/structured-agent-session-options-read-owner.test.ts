import { expect, it, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { AgentSessionModelCatalogResult } from '../../agent-session-wire'
import { structuredAgentSessionSeedCatalog } from '../model-catalog/structured-agent-session-seed-catalog'
import type { AgentSessionOptionsResult } from '../protocol/agent-session-options-result'
import { createStructuredSessionSelectionController } from '../selection/structured-agent-session-selection-operations'
import {
  commitStructuredAgentSessionOption,
  createStructuredAgentSessionOptionState
} from '../structured-agent-session-options'
import { structuredAgentSessionOptionSnapshot } from '../view/structured-agent-session-option-snapshot'
import { createStructuredAgentSessionOptionsReadOwner } from './structured-agent-session-options-read-owner'

it('retires verified picker rows when the mounted chat leaves their account or runtime', async () => {
  const optionCatalog = structuredAgentSessionSeedCatalog('codex')
  const seed = () => createStructuredAgentSessionOptionState('codex', optionCatalog)
  const reader = createStructuredAgentSessionOptionsReadOwner(seed())
  const detach = reader.attach({
    owner: ['codex', 'same-chat'],
    reset: [],
    sessionId: 'same-chat',
    fence: 1,
    seed,
    controller: createStructuredSessionSelectionController(() => {}),
    eligible: false,
    optionCatalog,
    newLaunch: true,
    coherentCatalog: true,
    authority: () => 'fixture',
    isCurrent: () => true,
    request: async () => ({ models: [], current: {} })
  })
  const listed = (...ids: string[]): AgentSessionModelCatalogResult => ({
    origin: 'probe',
    models: ids.map((id) => ({ id, label: id, isDefault: false, efforts: [] })),
    fetchedAt: 1,
    verified: true
  })
  const modelChoices = () => {
    const model = structuredAgentSessionOptionSnapshot(reader.getSnapshot().optionState).find(
      (row) => row.id === 'model'
    )
    return model?.kind.type === 'select' ? model.kind.choices.map(({ value }) => value) : []
  }
  try {
    const accountA = { runtime: 'host:1', account: 'a', pinned: false }
    reader.setModelCatalogScope(accountA, optionCatalog)
    reader.receiveCatalog(listed('a-selected', 'a-only'), 'settled', accountA)
    assert.deepEqual(modelChoices(), ['a-selected', 'a-only'])
    assert.deepEqual(reader.getSnapshot().optionState.verifiedModelIds, ['a-selected', 'a-only'])
    reader.updateOptionState((state) =>
      commitStructuredAgentSessionOption(state, 'model', 'a-selected')
    )
    const selected = reader.getSnapshot().optionState.record
    reader.receiveCatalog(null, 'demand', accountA)
    assert.deepEqual(modelChoices(), ['a-selected', 'a-only'])
    assert.equal(reader.getSnapshot().optionState.record, selected)

    const pinned = { ...accountA, pinned: true }
    const changedWhilePinned = { ...pinned, account: 'b' }
    reader.setModelCatalogScope(pinned, optionCatalog)
    reader.setModelCatalogScope(changedWhilePinned, optionCatalog)
    reader.receiveCatalog(
      { origin: 'unknown', listingInProgress: true },
      'demand',
      changedWhilePinned
    )
    assert.deepEqual(modelChoices(), ['a-selected', 'a-only'])
    assert.equal(reader.getSnapshot().optionState.record, selected)

    const latePinnedRead = Promise.withResolvers<AgentSessionModelCatalogResult>()
    const publishPinned = latePinnedRead.promise.then((catalog) =>
      reader.receiveCatalog(catalog, 'settled', changedWhilePinned)
    )
    const accountB = { ...changedWhilePinned, pinned: false }
    reader.setModelCatalogScope(accountB, optionCatalog)
    assert.equal(reader.getSnapshot().optionState.catalogSource, 'seed')
    assert.equal(reader.getSnapshot().optionState.verifiedModelIds, undefined)
    assert.equal(modelChoices().includes('a-only'), false)
    reader.receiveCatalog({ origin: 'unknown', listingInProgress: true }, 'demand', accountB)
    reader.receiveCatalog(listed('b-only'), 'settled', accountB)
    latePinnedRead.resolve(listed('late-a-only'))
    await publishPinned
    assert.equal(modelChoices().includes('b-only'), true)
    assert.equal(modelChoices().includes('late-a-only'), false)

    const accountC = { ...accountB, account: 'c' }
    reader.setModelCatalogScope(accountC, optionCatalog)
    assert.equal(modelChoices().includes('b-only'), false)
    reader.receiveCatalog(listed('c-only'), 'settled', accountC)
    assert.equal(modelChoices().includes('c-only'), true)

    const newRuntime = { ...accountC, runtime: 'host:2', pinned: true }
    reader.setModelCatalogScope(newRuntime, optionCatalog)
    reader.receiveCatalog(listed('late-c-only'), 'settled', accountC)
    assert.equal(reader.getSnapshot().optionState.verifiedModelIds, undefined)
    assert.equal(modelChoices().includes('c-only'), false)
    assert.equal(modelChoices().includes('late-c-only'), false)
  } finally {
    detach()
  }
})

it('hides canSwitchAccount after a failed options read until the next accepted read', async () => {
  vi.useFakeTimers()
  const seed = () => createStructuredAgentSessionOptionState('claude')
  const reader = createStructuredAgentSessionOptionsReadOwner(seed())
  const owner = ['claude', 'session-a']
  const recovered: AgentSessionOptionsResult = {
    models: [],
    current: {},
    acceptsImages: true,
    canSwitchAccount: true
  }
  let unavailable = false
  const detach = reader.attach({
    owner,
    reset: [],
    sessionId: 'session-a',
    fence: 1,
    seed,
    controller: createStructuredSessionSelectionController(() => {}),
    eligible: true,
    optionCatalog: null,
    newLaunch: false,
    coherentCatalog: false,
    authority: () => 'host',
    isCurrent: () => true,
    request: async () => {
      if (unavailable) {
        throw new Error('options unavailable')
      }
      return structuredClone(recovered)
    }
  })
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(reader.supportFor(owner)?.result.canSwitchAccount).toBe(true)

    unavailable = true
    reader.invalidate()
    await vi.advanceTimersByTimeAsync(0)
    expect(reader.supportFor(owner)?.result).toMatchObject({
      canSwitchAccount: false,
      acceptsImages: true
    })

    unavailable = false
    await vi.runAllTimersAsync()
    expect(reader.supportFor(owner)?.result.canSwitchAccount).toBe(true)
  } finally {
    detach()
    vi.useRealTimers()
  }
})
