import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { McpEventConsumers, type McpEventConsumer } from './mcp-event-consumers'
import { eventually, InboxWorld, RecordingConsumer, settle } from './mcp-event-inbox.test-fixture'
import { MCP_EVENT_LIMITS } from './mcp-event-store'
import type { McpEventSource } from './mcp-event-types'

/** As in the module: how often a row is tried before it is dropped. */
const TRIES = 8

describe('handing rows to consumers', () => {
  let world: InboxWorld
  let consumers: McpEventConsumers
  let source: McpEventSource
  let now: number
  const subId = 'sub-1'

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world = await InboxWorld.create()
    consumers = new McpEventConsumers({
      store: () => world.store,
      timing: { retryBaseMs: 2, retryMaxMs: 5, rowLimitMs: 40 },
      now: () => now,
      random: () => 0.5
    })
    now = Date.UTC(2026, 11, 28, 12)
    source = await world.signIn()
  })

  afterEach(async () => {
    await consumers.stop()
    vi.restoreAllMocks()
    await world.dispose()
  })

  async function add(consumer: McpEventConsumer): Promise<void> {
    await world.store.hold(
      {
        subId,
        source,
        eventName: 'knotport.test.changed',
        arguments: {},
        maxAgeMs: null,
        consumerId: consumer.consumerId,
        refCount: 1
      },
      now
    )
    consumers.add(source, subId, consumer)
  }

  async function arrive(...eventIds: string[]): Promise<void> {
    for (const eventId of eventIds) {
      const event = { eventId, occurredAt: now, ageMs: 0, dataJson: '{"secret":"in the event"}' }
      await world.store.advance(subId, { event, cursor: null }, now)
    }
    consumers.dispatchToConsumers(subId)
  }

  it('hands more rows than one read holds, in order, whatever arrives meanwhile', async () => {
    const consumer = new RecordingConsumer()
    await add(consumer)
    const eventIds = Array.from({ length: 120 }, (_, n) => `e${n}`)
    await Promise.all([arrive(...eventIds.slice(0, 100)), settle(1)])
    await arrive(...eventIds.slice(100))
    await eventually(() => expect(consumer.seen).toEqual(eventIds))
  })

  it('hands a row again until its consumer takes it, and holds up no one else', async () => {
    let failures = 3
    const taken: string[] = []
    const failing = {
      consumerId: 'test:failing',
      onRow: ({ eventId }: { eventId: string | null }) => {
        if (eventId === 'one' && failures > 0) {
          failures -= 1
          throw new Error('Not now.')
        }
        taken.push(eventId ?? 'gap')
      }
    }
    const other = new RecordingConsumer('test:other')
    await add(failing)
    await add(other)
    await arrive('one', 'two')
    await eventually(() => expect(other.seen).toEqual(['one', 'two']))
    await eventually(() => expect(taken).toEqual(['one', 'two']))
  })

  it('gives up on a row its consumer can never take, so later ones still come', async () => {
    let tries = 0
    const taken: string[] = []
    await add({
      consumerId: 'test:stuck',
      onRow: ({ eventId }) => {
        if (eventId === 'bad') {
          tries += 1
          throw new Error('Never.')
        }
        taken.push(eventId ?? 'gap')
      }
    })
    await arrive('bad', 'good')
    await eventually(() => expect(taken).toEqual(['good']))
    expect(tries).toBe(TRIES)
  })

  it('counts its tries for each row on its own, also when a gap takes the place of one', async () => {
    const tries: string[] = []
    let stuck = true
    await add({
      consumerId: 'test:stuck',
      onRow: ({ kind, eventId }) => {
        const id = eventId ?? kind
        tries.push(id)
        // The old row is removed just before its last try, and then the gap fails at its first.
        if (id === 'old' && tries.length === TRIES - 1) {
          now += MCP_EVENT_LIMITS.rowAgeMs + 1
        }
        if (id === 'old' || (id === 'gap' && stuck)) {
          stuck = id !== 'gap'
          throw new Error('Not now.')
        }
      }
    })
    await arrive('old')
    await eventually(() => expect(tries).toHaveLength(TRIES + 1))
    await settle(40)
    expect(tries).toEqual([...Array.from({ length: TRIES - 1 }, () => 'old'), 'gap', 'gap'])
    await arrive('new')
    await eventually(() => expect(tries.at(-1)).toBe('new'))
  })

  it('hands a row again when its consumer never settles it, and tells the first call', async () => {
    const signals: AbortSignal[] = []
    const taken: string[] = []
    await add({
      consumerId: 'test:hanging',
      onRow: async ({ eventId }, signal) => {
        signals.push(signal)
        if (signals.length === 1) {
          await new Promise(() => undefined)
        }
        taken.push(eventId ?? 'gap')
      }
    })
    await arrive('one', 'two')
    await eventually(() => expect(taken).toEqual(['one', 'two']))
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, false, false])
  })

  it('logs what kind of failure it was, and nothing an error quotes', async () => {
    const taken: string[] = []
    await add({
      consumerId: 'test:quoting',
      onRow: ({ eventId, data }) => {
        if (eventId === 'bad') {
          throw new TypeError(`Cannot use ${JSON.stringify(data)}`)
        }
        taken.push(eventId ?? 'gap')
      },
      onStanding: () => {
        throw new Error('Cannot show Bearer token-a')
      }
    })
    consumers.standing(subId, 'active', null)
    await arrive('bad', 'good')
    await eventually(() => expect(taken).toEqual(['good']))
    const logged = vi.mocked(console.warn).mock.calls.map((args) => args.map(String).join(' '))
    expect(logged).toContain(
      '[mcp-events] test:quoting could not handle an event, skipped: TypeError'
    )
    expect(logged).toContain('[mcp-events] test:quoting failed on a state change: Error')
    expect(logged.join('\n')).not.toMatch(/secret|in the event|Bearer|token-a|Cannot/)
  })

  it('waits, when stopped, until the row in hand has its place saved', async () => {
    let finish = (): void => undefined
    const taken: string[] = []
    await add({
      consumerId: 'test:slow',
      onRow: async ({ eventId }) => {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        taken.push(eventId ?? 'gap')
      }
    })
    await arrive('one', 'two')
    await settle(20)
    const stopping = consumers.stop()
    finish()
    await stopping
    expect(taken).toEqual(['one'])
    const left = await world.store.pendingRows(source, 'test:slow', subId, 10, now)
    expect(left.map((row) => row.eventId)).toEqual(['two'])
  })

  it('hands over nothing more once removed, even rows already read', async () => {
    const consumer = new RecordingConsumer()
    const { onRow } = consumer
    await add({
      consumerId: consumer.consumerId,
      onRow: (row) => {
        onRow(row)
        consumers.remove(subId, consumer.consumerId)
      }
    })
    await arrive('one', 'two', 'three')
    await eventually(() => expect(consumer.seen).toEqual(['one']))
    await settle(40)
    expect(consumer.seen).toEqual(['one'])
  })
})
