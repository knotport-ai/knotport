// How old an event may be is each consumer's own, though the ones that ask for the same thing share a
// subscription.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishSystemResume } from '../power/system-power-lifecycle'
import { eventually, InboxWorld, RecordingConsumer, settle } from './mcp-event-inbox.test-fixture'
import type { McpEventLease } from './mcp-event-lease'
import type { McpEventSource } from './mcp-event-types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const SHORT = 10 * MINUTE
const LONG = 2 * HOUR

describe('consumers of one subscription that reach back differently', () => {
  let world: InboxWorld
  let source: McpEventSource
  let short: RecordingConsumer
  let long: RecordingConsumer

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world = await InboxWorld.create()
    source = await world.enabledSource()
    short = new RecordingConsumer('test:short')
    long = new RecordingConsumer('test:long')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.dispose()
  })

  const acquireShort = (): Promise<McpEventLease> =>
    world.acquire(source, short, { maxAgeMs: SHORT })
  const acquireLong = (): Promise<McpEventLease> => world.acquire(source, long, { maxAgeMs: LONG })

  /** Three hours, one hour and no time at all ago. */
  function sendMissed(): void {
    world.server.emit('ancient', { ageMs: 3 * HOUR })
    world.server.emit('old', { ageMs: HOUR })
    world.server.emit('recent')
  }

  /** How far back each connection asked for, which is counted from when it was made. */
  function askedFor(from: number): number[] {
    return world.server.requests
      .slice(from)
      .filter(({ method }) => method.startsWith('events/') && method !== 'events/list')
      .map(({ params }) => Math.floor(Number(params.maxAgeMs) / MINUTE) * MINUTE)
  }

  /** The gap the server reported and an event too old for the consumer may reach it one by one. */
  function seenBy(consumer: RecordingConsumer): string[] {
    return consumer.seen.filter((id, index, seen) => id !== 'gap' || seen[index - 1] !== 'gap')
  }

  it.each([
    ['poll', 'the short one', true],
    ['poll', 'the long one', false],
    ['push', 'the short one', true],
    ['push', 'the long one', false]
  ] as const)(
    'each get what they asked for by %s after a restart, when %s comes first',
    async (mode, _name, shortFirst) => {
      world.server.delivery = [mode]
      const register = async (): Promise<void> => {
        await (shortFirst ? acquireShort() : acquireLong())
        await (shortFirst ? acquireLong() : acquireShort())
      }
      await register()
      await eventually(() => expect(short.standing).toBe('active'))
      await world.inbox.stop()
      sendMissed()

      await world.restart()
      source = await world.signIn()
      const from = world.server.requests.length
      await (shortFirst ? acquireShort() : acquireLong())
      // The first one alone already brings what the other is owed.
      const first = shortFirst ? short : long
      await eventually(() => expect(first.seen).toContain('recent'))
      await (shortFirst ? acquireLong() : acquireShort())
      await eventually(() => {
        expect(seenBy(short)).toEqual(['gap', 'recent'])
        expect(long.seen).toEqual(['gap', 'old', 'recent'])
      })
      expect(askedFor(from)[0]).toBe(LONG)
      await settle()
      expect(seenBy(short)).toEqual(['gap', 'recent'])
      expect(long.seen).toEqual(['gap', 'old', 'recent'])
    }
  )

  it('reaches back without a limit while one consumer has none', async () => {
    const all = new RecordingConsumer('test:all')
    await acquireShort()
    const { subId, release } = await world.acquire(source, all)
    expect(world.storedSubscription(subId)?.maxAgeMs).toBeNull()
    await eventually(() => expect(short.standing).toBe('active'))
    await world.inbox.stop()
    sendMissed()
    await world.restart()
    source = await world.signIn()
    await acquireShort()
    const lease = await world.acquire(source, all)
    await eventually(() => expect(all.seen).toEqual(['ancient', 'old', 'recent']))
    await eventually(() => expect(seenBy(short)).toEqual(['gap', 'recent']))
    await lease.release()
    expect(world.storedSubscription(subId)?.maxAgeMs).toBe(SHORT)
    // From before the restart: it is not this run's to let go.
    await release()
    expect(world.storedSubscription(subId)).toMatchObject({ refCount: 1 })
  })

  it('stops reaching back for the longest once it is let go', async () => {
    const { subId } = await acquireShort()
    const lease = await acquireLong()
    await eventually(() => expect(short.standing).toBe('active'))
    expect(world.storedSubscription(subId)?.maxAgeMs).toBe(LONG)
    await lease.release()
    expect(world.storedSubscription(subId)?.maxAgeMs).toBe(SHORT)

    // The next connection asks for the shorter one, which skips the old event at the server.
    world.server.intercept = () => ({ status: 503 })
    await settle(60)
    sendMissed()
    const from = world.server.requests.length
    world.server.intercept = null
    publishSystemResume()
    await eventually(() => expect(seenBy(short)).toEqual(['gap', 'recent']))
    expect(askedFor(from).at(-1)).toBe(SHORT)
    expect(long.rows).toEqual([])
  })

  it('reaches back further for one that joins while the server is away', async () => {
    await acquireShort()
    await eventually(() => expect(short.standing).toBe('active'))
    world.server.intercept = () => ({ status: 503 })
    await settle(60)
    await acquireLong()
    sendMissed()
    world.server.intercept = null
    publishSystemResume()
    await eventually(() => expect(long.seen).toEqual(['gap', 'old', 'recent']))
    await eventually(() => expect(seenBy(short)).toEqual(['gap', 'recent']))
  })

  it('hands no event over once it became too old while its consumer could not take it', async () => {
    let busy = true
    const { subId } = await world.acquire(source, short, {
      maxAgeMs: SHORT,
      onRow: (row) => {
        if (busy) {
          throw new Error('Busy.')
        }
        short.onRow(row)
      }
    })
    await acquireLong()
    await eventually(() => expect(short.standing).toBe('active'))
    world.server.emit('one')
    await eventually(() => expect(long.seen).toEqual(['one']))
    world.aheadMs = SHORT + MINUTE
    world.server.emit('two')
    await eventually(() => expect(world.storedIds(subId)).toEqual(['one', 'two']))
    busy = false
    await eventually(() => expect(short.seen).toEqual(['gap', 'two']))
    expect(long.seen).toEqual(['one', 'two'])
  })

  it('tells the age of an event by its server’s clock, not this computer’s', async () => {
    world.aheadMs = 5 * HOUR
    await acquireShort()
    await eventually(() => expect(short.standing).toBe('active'))
    world.server.emit('one')
    await eventually(() => expect(short.seen).toEqual(['one']))
  })
})
