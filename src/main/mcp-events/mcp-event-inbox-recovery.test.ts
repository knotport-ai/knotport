import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { publishSystemResume, publishSystemSuspend } from '../power/system-power-lifecycle'
import { eventually, InboxWorld, RecordingConsumer, settle } from './mcp-event-inbox.test-fixture'

describe('the event inbox across time offline', () => {
  let world: InboxWorld
  let consumer: RecordingConsumer

  beforeEach(async () => {
    world = await InboxWorld.create()
    consumer = new RecordingConsumer()
  })

  afterEach(() => world.dispose())

  it('delivers new events once each, marked as outside input', async () => {
    const source = await world.enabledSource()
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.server.emit('one', { data: { state: 'issued' } })
    world.server.emit('two')
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two']))
    expect(consumer.rows[0]).toMatchObject({
      key: `mcp:${source.sourceId}:one`,
      data: { state: 'issued' },
      tainted: true
    })
    expect(world.storedSubscription(subId)).toMatchObject({ state: 'active', refCount: 1 })
  })

  it('catches up after a quit from where it was', async () => {
    const source = await world.enabledSource()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.server.emit('before')
    await eventually(() => expect(consumer.seen).toEqual(['before']))
    await world.inbox.stop()
    world.server.emit('while away')
    await world.restart()
    await world.acquire(await world.signIn(), consumer)
    await eventually(() => expect(consumer.seen).toEqual(['before', 'while away']))
    await settle()
    expect(consumer.seen).toEqual(['before', 'while away'])
  })

  it('skips events past the reach back and says so with one gap', async () => {
    const source = await world.enabledSource()
    await world.acquire(source, consumer, { maxAgeMs: 60_000 })
    await eventually(() => expect(consumer.standing).toBe('active'))
    await world.inbox.stop()
    world.server.emit('old', { ageMs: 3_600_000 })
    world.server.emit('recent')
    await world.restart()
    await world.acquire(await world.signIn(), consumer, { maxAgeMs: 60_000 })
    await eventually(() => expect(consumer.seen).toEqual(['gap', 'recent']))
    await settle()
    expect(consumer.seen).toEqual(['gap', 'recent'])
  })

  it('records a gap when the server no longer has what was missed', async () => {
    const source = await world.enabledSource()
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    await world.inbox.stop()
    world.server.emit('lost')
    world.server.forgetHistory()
    await world.restart()
    await world.acquire(await world.signIn(), consumer)
    await eventually(() => expect(consumer.seen).toEqual(['gap']))
    world.server.emit('after')
    await eventually(() => expect(consumer.seen).toEqual(['gap', 'after']))
    expect(world.storedSubscription(subId)?.lastGapAt).toBeTypeOf('number')
  })

  it.each([['poll'], ['push']] as const)(
    'saves the cursor that moves while nothing arrives by %s',
    async (mode) => {
      world.server.delivery = [mode]
      const source = await world.enabledSource()
      const { subId } = await world.acquire(source, consumer)
      await eventually(() => expect(consumer.standing).toBe('active'))
      world.server.moveOn()
      world.server.moveOn()
      await eventually(() => {
        expect(world.storedSubscription(subId)).toMatchObject({
          cursor: world.server.cursorOf(2),
          deliveryMode: mode
        })
      })
      expect(consumer.rows).toEqual([])
    }
  )

  it('saves moved cursors when the computer sleeps and when Knotport quits', async () => {
    world.timing = { ...world.timing, cursorSaveMs: 60_000 }
    await world.restart()
    const source = await world.enabledSource()
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    const savedCursor = (): string | null | undefined => world.storedSubscription(subId)?.cursor
    world.server.moveOn()
    await settle()
    expect(savedCursor()).toBe(world.server.cursorOf(0))
    publishSystemSuspend()
    await eventually(() => expect(savedCursor()).toBe(world.server.cursorOf(1)))
    publishSystemResume()
    await eventually(() => expect(consumer.standings.length).toBeGreaterThan(1))
    world.server.moveOn()
    await settle()
    await world.inbox.stop()
    expect(savedCursor()).toBe(world.server.cursorOf(2))
  })

  it('reconnects each subscription after a wake, spread out, and misses nothing', async () => {
    world.server.delivery = ['push']
    world.timing = { ...world.timing, wakeJitterMs: 200 }
    await world.restart()
    const source = await world.enabledSource()
    const consumers = [1, 2, 3, 4, 5].map((n) => new RecordingConsumer(`test:${n}`))
    for (const [index, each] of consumers.entries()) {
      await world.acquire(source, each, { arguments: { index } })
    }
    // Each has its first answer, and so a place to go on from.
    await eventually(() =>
      expect(consumers.map(({ standing }) => standing)).toEqual(consumers.map(() => 'active'))
    )
    publishSystemSuspend()
    const before = world.server.requests.length
    world.server.emit('during sleep')
    publishSystemResume()
    await eventually(() =>
      expect(
        world.server.requests.slice(before).filter(({ method }) => method === 'events/stream')
      ).toHaveLength(5)
    )
    const starts = world.server.requests
      .slice(before)
      .filter(({ method }) => method === 'events/stream')
      .map(({ at }) => at)
    expect(Math.max(...starts) - Math.min(...starts)).toBeGreaterThan(10)
    await eventually(() => {
      for (const each of consumers) {
        expect(each.seen).toEqual(['during sleep'])
      }
    })
  })

  it('connects again on its own after the server goes away', async () => {
    const source = await world.enabledSource()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    const port = Number(new URL(world.server.url).port)
    const lastUrl = world.server.url
    await world.server.disconnect()
    await settle()
    world.server.emit('while down')
    await world.server.listen(port)
    expect(world.server.url).toBe(lastUrl)
    await eventually(() => expect(consumer.seen).toEqual(['while down']))
  })
})
