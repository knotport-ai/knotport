// What a server sends, and what nobody asks for any more, does not pile up on this computer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eventually, InboxWorld, RecordingConsumer, settle } from './mcp-event-inbox.test-fixture'
import { MCP_EVENT_SIZES } from './mcp-event-occurrence'
import { MCP_EVENT_MESSAGE_BYTES } from './mcp-event-response-limit'
import { MCP_EVENT_LIMITS } from './mcp-event-store'
import type { McpEventSource } from './mcp-event-types'

const DAY = 24 * 60 * 60 * 1000

describe('how much the event inbox takes and keeps', () => {
  let world: InboxWorld
  let source: McpEventSource
  let consumer: RecordingConsumer
  /** The size of every request that crossed to the worker, and its text. */
  let crossed: string[]

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world = await InboxWorld.create()
    source = await world.enabledSource()
    consumer = new RecordingConsumer()
    crossed = []
    watchWorker()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.dispose()
  })

  function watchWorker(): void {
    world.worker.controls.crashesOn = (request) => {
      crossed.push(JSON.stringify(request))
      return false
    }
  }

  async function subscribed(): Promise<string> {
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    return subId
  }

  it.each([['poll'], ['push']] as const)(
    'cuts an oversized event by %s before it goes to the worker',
    async (mode) => {
      world.server.delivery = [mode]
      await subscribed()
      world.server.emit('big', { data: { text: 'x'.repeat(4 * MCP_EVENT_SIZES.dataBytes) } })
      world.server.emit('small')
      await eventually(() => expect(consumer.seen).toEqual(['big', 'small']))
      expect(consumer.rows[0]).toMatchObject({ data: null, oversized: true, tainted: true })
      expect(consumer.rows[1]).toMatchObject({ data: { id: 'small' }, oversized: false })
      expect(crossed.filter((request) => request.includes('"big"'))).not.toEqual([])
      expect(Math.max(...crossed.map((request) => request.length))).toBeLessThan(2_000)
    }
  )

  it('hands over an event nested too deep without its data, and the ones after it', async () => {
    await subscribed()
    // Small enough to keep, and more than one thread can pass to another.
    const data: object = JSON.parse(`{"a":${'['.repeat(5_000)}${']'.repeat(5_000)}}`)
    world.server.emit('deep', { data })
    world.server.emit('after')
    await eventually(() => expect(consumer.seen).toEqual(['deep', 'after']))
    expect(consumer.rows[0]).toMatchObject({ data: null, oversized: true })
  })

  it('never sends the worker a cursor too long to keep, and starts from now without it', async () => {
    world.server.cursorPad = 'c'.repeat(MCP_EVENT_SIZES.cursorBytes)
    const subId = await subscribed()
    world.server.emit('one')
    world.server.emit('two')
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two']))
    expect(Math.max(...crossed.map((request) => request.length))).toBeLessThan(2_000)
    expect(world.storedSubscription(subId)?.cursor).toBeNull()

    await world.inbox.stop()
    world.server.emit('while away')
    await world.restart()
    await world.acquire(await world.signIn(), consumer)
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two', 'gap']))
    world.server.emit('three')
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two', 'gap', 'three']))
  })

  it.each([['poll'], ['push']] as const)(
    'skips an answer by %s that is too large to read, with a gap',
    async (mode) => {
      world.server.delivery = [mode]
      // Reading this much takes a while, in which no heartbeat gets through.
      world.server.heartbeatMs = 5_000
      await subscribed()
      world.server.emit('endless', { data: { text: 'x'.repeat(MCP_EVENT_MESSAGE_BYTES) } })
      await eventually(() => expect(consumer.seen).toEqual(['gap']))
      world.server.emit('after')
      await eventually(() => expect(consumer.seen).toEqual(['gap', 'after']))
      expect(consumer.standing).toBe('active')
    }
  )

  it('removes old events of a subscription that nothing arrives for or reads', async () => {
    await world.inbox.stop()
    world.timing = { ...world.timing, tidyMs: 20 }
    await world.restart()
    source = await world.signIn()
    const subId = await subscribed()
    world.server.emit('one')
    await eventually(() => expect(consumer.seen).toEqual(['one']))
    await settle()
    expect(world.storedIds(subId)).toEqual(['one'])
    world.aheadMs = MCP_EVENT_LIMITS.rowAgeMs + DAY
    await eventually(() => expect(world.storedIds(subId)).toEqual([]))
    expect(consumer.seen).toEqual(['one'])
  })

  it('removes them at the next start before anything is read', async () => {
    const { subId } = await world.acquire(source, consumer, {
      onRow: () => {
        throw new Error('Not yet.')
      }
    })
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.server.emit('one')
    await eventually(() => expect(world.storedIds(subId)).toEqual(['one']))
    await world.restart()
    world.aheadMs = MCP_EVENT_LIMITS.rowAgeMs + DAY
    source = await world.signIn()
    expect(world.storedIds(subId)).toEqual([])
    const later = new RecordingConsumer()
    await world.acquire(source, later)
    await eventually(() => expect(later.seen).toEqual(['gap']))
  })

  it('keeps an account’s place for a month from its sign-out, however long it was signed in', async () => {
    const subId = await subscribed()
    world.aheadMs = 3 * MCP_EVENT_LIMITS.unusedMs
    await world.signIn('account-b')
    world.aheadMs += MCP_EVENT_LIMITS.unusedMs - DAY
    await world.restart()
    await world.signIn('account-b')
    expect(world.storedSubscription(subId)).not.toBeNull()
    world.aheadMs += 2 * DAY
    await world.restart()
    await world.signIn('account-b')
    expect(world.storedSubscription(subId)).toBeNull()
  })
})
