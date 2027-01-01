import { expect, it, vi } from 'vitest'
import { botReadEntryLookup, tellBotReadPending, type BotReadEntry } from './bot-host-read-entry'

const BOT = { hostId: 'local', id: 'one' } as const

it('opens an entry from the kept value alone, for a read with no answer of its own', () => {
  const entries = new Map<string, BotReadEntry<string>>()
  const entry = botReadEntryLookup(entries, new Map())(BOT)
  expect(entry).toStrictEqual({
    bot: BOT,
    value: null,
    failure: null,
    listeners: new Set(),
    latest: 0,
    scheduled: false,
    timer: null,
    inFlight: false,
    landed: false,
    missed: false,
    again: false,
    startedAt: 0,
    parts: null,
    more: [],
    settled: new Set()
  })
  const [key] = entries.keys()
  expect(botReadEntryLookup(entries, new Map([[key, 'other']]))(BOT)).toBe(entry)
  expect(botReadEntryLookup(new Map(), new Map([[key, 'kept']]))(BOT).value).toBe('kept')
  const listener = vi.fn()
  tellBotReadPending(entry, new Set([listener]), () => (entry.scheduled = true))
  expect(listener).toHaveBeenCalledOnce()
})
