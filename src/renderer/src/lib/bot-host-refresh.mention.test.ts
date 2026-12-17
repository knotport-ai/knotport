// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { readLocalBotCatalogStatus } from './bot-catalog-snapshot'
import { refreshBotHost, refreshLocalBotsForMention } from './bot-host-refresh'

const call = vi.hoisted(() => vi.fn(async () => ({ bots: [] })))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: call }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('joins an initial read, limits repeated automatic lookups and lets Retry recover the local catalog', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  call.mockRejectedValueOnce(new Error('Unavailable')).mockRejectedValueOnce(new Error('Offline'))
  expect(readLocalBotCatalogStatus()).toBe('pending')
  const initial = refreshBotHost('local')
  expect(refreshLocalBotsForMention(false)).toBe(initial)
  await initial
  expect(readLocalBotCatalogStatus()).toBe('failed')
  await refreshLocalBotsForMention(false)
  await refreshLocalBotsForMention(false)
  expect(call).toHaveBeenCalledTimes(2)
  expect(readLocalBotCatalogStatus()).toBe('failed')
  await refreshLocalBotsForMention(true)
  expect(call).toHaveBeenCalledTimes(3)
  expect(call).toHaveBeenLastCalledWith(
    { kind: 'local' },
    'bots.list',
    undefined,
    expect.anything()
  )
  expect(readLocalBotCatalogStatus()).toBe('ready')
})
