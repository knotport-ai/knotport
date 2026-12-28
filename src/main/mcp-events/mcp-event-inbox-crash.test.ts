import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { closeBotsDbStores } from '../bots/db-worker/bots-db-worker-entry'
import { eventually, InboxWorld, RecordingConsumer, settle } from './mcp-event-inbox.test-fixture'

/** A process of its own that stores one event and is killed where the test asks. */
const KILLED_WRITER = `
import { McpEventStore } from ${JSON.stringify(resolve(__dirname, 'mcp-event-store.ts'))}
const { path, subId, cursor, killed } = JSON.parse(process.env.WRITE)
const store = McpEventStore.open(path)
const die = () => process.kill(process.pid, 'SIGKILL')
if (killed === 'between event and cursor') {
  store.db.function('die', die)
  store.db.exec(\`CREATE TEMP TRIGGER killed BEFORE UPDATE OF cursor ON mcp_event_subscriptions
    BEGIN SELECT die(); END\`)
}
const event = { eventId: 'two', occurredAt: Date.now(), ageMs: 0, dataJson: '{"n":2}' }
store.advance(subId, { event, cursor }, Date.now())
die()
`

let writer = ''

beforeAll(async () => {
  const built = await build({
    stdin: { contents: KILLED_WRITER, resolveDir: __dirname, loader: 'js' },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs'
  })
  writer = built.outputFiles[0]?.text ?? ''
})

describe('the event inbox after a kill', () => {
  let world: InboxWorld
  let consumer: RecordingConsumer

  beforeEach(async () => {
    world = await InboxWorld.create()
    consumer = new RecordingConsumer()
  })

  afterEach(() => world.dispose())

  it.each([
    // The transaction never committed: neither the event nor its cursor is there, so it comes again.
    ['between event and cursor', { rows: 1, cursor: 1, polledFrom: 1 }],
    // Both are there and no consumer was told: it is handed over from the inbox, not fetched again.
    ['between cursor and consumer', { rows: 2, cursor: 2, polledFrom: 2 }]
  ])('hands an event over once when killed %s', async (killed, expected) => {
    const source = await world.enabledSource()
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.server.emit('one')
    await eventually(() => expect(consumer.seen).toEqual(['one']))
    await world.inbox.stop()
    closeBotsDbStores()

    world.server.emit('two')
    const result = spawnSync(process.execPath, ['-e', writer], {
      cwd: world.folder,
      env: {
        ...process.env,
        WRITE: JSON.stringify({
          path: join(world.folder, 'mcp-events.sqlite'),
          subId,
          cursor: world.server.cursorOf(2),
          killed
        })
      }
    })
    expect(result.signal, result.stderr.toString()).toBe('SIGKILL')

    await world.restart()
    expect(world.storedIds(subId)).toHaveLength(expected.rows)
    expect(world.storedSubscription(subId)?.cursor).toBe(world.server.cursorOf(expected.cursor))
    const before = world.server.requests.length
    const other = new RecordingConsumer('test:other')
    const again = await world.signIn()
    await world.acquire(again, consumer)
    await world.acquire(again, other)
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two']))
    world.server.emit('three')
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two', 'three']))
    await settle()
    expect(consumer.seen).toEqual(['one', 'two', 'three'])
    expect(
      world.server.requests.slice(before).find(({ method }) => method === 'events/poll')?.params
        .cursor
    ).toBe(world.server.cursorOf(expected.polledFrom))
  })

  it('stores nothing past an event it could not store, and fetches it again', async () => {
    const source = await world.enabledSource()
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    let lost = 0
    world.worker.controls.crashesOn = ({ op, args }) => {
      const crashes = op === 'advance' && JSON.stringify(args).includes('"eventId":"one"')
      lost += crashes ? 1 : 0
      return crashes && lost === 1
    }
    world.server.emit('one')
    world.server.emit('two')
    await eventually(() => expect(consumer.seen).toEqual(['one', 'two']))
    expect(lost).toBe(2)
    await eventually(() =>
      expect(world.storedSubscription(subId)?.cursor).toBe(world.server.cursorOf(2))
    )
  })

  it('hands a row over again under the same key when its place was not saved', async () => {
    const source = await world.enabledSource()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.worker.controls.crashesOn = ({ op }) => op === 'consumed'
    world.server.emit('one')
    await eventually(() => expect(consumer.seen).toEqual(['one']))
    // While running, the handled row is remembered even though the store never took it.
    await settle()
    expect(consumer.seen).toEqual(['one'])
    await world.crash()
    const later = new RecordingConsumer()
    await world.acquire(await world.signIn(), later)
    await eventually(() => expect(later.seen).toEqual(['one']))
    expect(later.rows[0]?.key).toBe(consumer.rows[0]?.key)
  })
})
