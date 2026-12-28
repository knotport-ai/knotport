import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  EVENT_NAME,
  eventually,
  InboxWorld,
  RecordingConsumer,
  SERVER,
  settle
} from './mcp-event-inbox.test-fixture'

describe('whose events the inbox takes', () => {
  let world: InboxWorld

  beforeEach(async () => {
    world = await InboxWorld.create()
    world.server.tokens.set('token-b', 'account-b')
  })

  afterEach(() => world.dispose())

  it('takes nothing from a server its Owner has not switched on', async () => {
    const source = await world.signIn()
    expect(source.enabled).toBe(false)
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer)
    await settle()
    expect(world.server.requests).toEqual([])
    await world.inbox.setSourceEnabled(source, true)
    await eventually(() => expect(consumer.standing).toBe('active'))
  })

  it('never fetches what was sent while a server was switched off', async () => {
    const source = await world.enabledSource()
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    await world.inbox.setSourceEnabled(source, false)
    const requests = world.server.requests.length
    world.server.emit('while off')
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    await world.inbox.setSourceEnabled(source, true)
    await eventually(() => expect(consumer.standings).toHaveLength(2))
    world.server.emit('back on')
    await eventually(() => expect(consumer.seen).toEqual(['back on']))
  })

  it('ends an account’s subscriptions when another signs in, and keeps the two apart', async () => {
    const sourceA = await world.enabledSource()
    const forA = new RecordingConsumer()
    const leaseA = await world.acquire(sourceA, forA)
    await eventually(() => expect(forA.standing).toBe('active'))
    world.server.emit('a1')
    await eventually(() => expect(forA.seen).toEqual(['a1']))

    world.signedIn = { token: 'token-b', principalKey: 'account-b' }
    const sourceB = await world.signIn('account-b')
    expect(sourceB).toMatchObject({ principalKey: 'account-b', enabled: false })
    await world.inbox.setSourceEnabled(sourceB, true)
    const forB = new RecordingConsumer()
    const leaseB = await world.acquire(sourceB, forB)
    await eventually(() => expect(forB.standing).toBe('active'))
    expect(leaseB.subId).not.toBe(leaseA.subId)

    const switched = world.server.requests.length
    world.server.emit('a2')
    world.server.emit('b1', { account: 'account-b' })
    await eventually(() => expect(forB.seen).toEqual(['b1']))
    await settle()
    expect(forA.seen).toEqual(['a1'])
    const accounts = world.server.requests.slice(switched).map(({ account }) => account)
    expect(new Set(accounts)).toEqual(new Set(['account-b']))
    const cursors = world.server.requests
      .filter(({ account }) => account === 'account-b')
      .flatMap(({ params }) => (typeof params.cursor === 'string' ? [params.cursor] : []))
    expect(cursors.every((cursor) => cursor.startsWith('cursor:account-b:'))).toBe(true)
    expect(world.storedIds(leaseA.subId)).toEqual(['a1'])
    expect(world.storedIds(leaseB.subId)).toEqual(['b1'])
    // The first account's lease ended with it, so letting go of it now changes nothing.
    await leaseA.release()
    expect(world.storedSubscription(leaseA.subId)).toMatchObject({ refCount: 0 })

    world.signedIn = { token: 'token-a', principalKey: 'account-a' }
    const backAsA = await world.signIn()
    // Switched on before, and still.
    expect(backAsA).toMatchObject({ sourceId: sourceA.sourceId, enabled: true })
    await world.acquire(backAsA, forA)
    await eventually(() => expect(forA.seen).toEqual(['a1', 'a2']))
  })

  it('stops everything on a sign-out', async () => {
    const source = await world.enabledSource()
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.signedIn = null
    expect(await world.inbox.usePrincipal(SERVER, null)).toBeNull()
    expect(await world.inbox.sources()).toEqual([])
    const requests = world.server.requests.length
    world.server.emit('signed out')
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(consumer.rows).toEqual([])
  })

  it('takes no events once the credential is another account’s, even before it is told', async () => {
    const source = await world.enabledSource()
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.signedIn = { token: 'token-b', principalKey: 'account-b' }
    world.server.tokens.delete('token-a')
    await eventually(() => expect(consumer.standing).toBe('needs_sign_in'))
    expect(world.server.requests.some(({ account }) => account === 'account-b')).toBe(false)
  })

  it('subscribes once for several consumers and ends with the last', async () => {
    const source = await world.enabledSource()
    const first = new RecordingConsumer('test:first')
    const second = new RecordingConsumer('test:second')
    const one = await world.acquire(source, first, { arguments: { b: 1, a: { d: 2, c: 3 } } })
    await eventually(() => expect(first.standing).toBe('active'))
    world.server.emit('one')
    await eventually(() => expect(first.seen).toEqual(['one']))
    const two = await world.acquire(source, second, { arguments: { a: { c: 3, d: 2 }, b: 1 } })
    expect(two.subId).toBe(one.subId)
    expect(world.storedSubscription(one.subId)).toMatchObject({ refCount: 2 })
    world.server.emit('two')
    await eventually(() => expect(second.seen).toEqual(['two']))
    expect(first.seen).toEqual(['one', 'two'])

    await one.release()
    world.server.emit('three')
    await eventually(() => expect(second.seen).toEqual(['two', 'three']))
    expect(first.seen).toEqual(['one', 'two'])
    await two.release()
    const requests = world.server.requests.length
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(world.storedSubscription(one.subId)).toBeNull()
    expect(world.server.count('server/discover')).toBe(1)
  })

  it('opens nothing until someone signs in', async () => {
    expect(await world.inbox.usePrincipal(SERVER, null)).toBeNull()
    expect(await world.inbox.sources()).toEqual([])
    expect(world.worker.controls.spawned).toBe(0)
    await world.inbox.stop()
    expect(world.worker.controls.spawned).toBe(0)
    await expect(
      world.inbox.acquire({
        source: { sourceId: 'any', generation: 1 },
        eventName: EVENT_NAME,
        consumerId: 'test:late',
        onRow: () => undefined
      })
    ).rejects.toThrow('stopped')
  })
})
