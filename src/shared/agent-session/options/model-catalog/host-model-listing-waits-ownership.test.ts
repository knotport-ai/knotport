import { expect, it } from 'vitest'
import type { AgentSessionModelCatalogResult } from '../../agent-session-wire'
import {
  isHostModelListingWaitInFlight,
  joinHostModelListingWait
} from './host-model-listing-waits'

it('withdraws only the last caller and ignores its retired response after reopen', async () => {
  const result = Promise.withResolvers<AgentSessionModelCatalogResult>()
  const replacement = Promise.withResolvers<AgentSessionModelCatalogResult>()
  const observed: AgentSessionModelCatalogResult[] = []
  const transport = { close: () => {} }
  let cancellation: AbortSignal | undefined
  const read = (signal?: AbortSignal) => {
    cancellation = signal
    return result.promise
  }
  const first = joinHostModelListingWait('chat', read, () => {}, transport, true)
  const second = joinHostModelListingWait('chat', read, () => {}, transport, true)
  first()
  expect(cancellation?.aborted).toBe(false)
  second()
  expect(cancellation?.aborted).toBe(true)

  joinHostModelListingWait(
    'chat',
    () => replacement.promise,
    (catalog) => {
      if (catalog) {
        observed.push(catalog)
      }
    },
    transport,
    true
  )
  result.resolve({ origin: 'unknown' })
  await result.promise
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(isHostModelListingWaitInFlight('chat', transport)).toBe(true)
  expect(observed).toEqual([])
  const terminal = {
    origin: 'unknown',
    listingInProgress: true,
    completionWaitEnded: true
  } as const
  replacement.resolve(terminal)
  await replacement.promise
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(observed).toEqual([terminal])
  expect(isHostModelListingWaitInFlight('chat', transport)).toBe(false)
})
