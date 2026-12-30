import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EVENT_NAME,
  eventually,
  InboxWorld,
  RecordingConsumer,
  SERVER,
  settle
} from './mcp-event-inbox.test-fixture'
import type { McpEventSource } from './mcp-event-types'

const ENDED = 'The sign-in this event source was for has ended.'

describe('what is left of a sign-in that has ended', () => {
  let world: InboxWorld
  let source: McpEventSource

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world = await InboxWorld.create()
    world.server.tokens.set('token-b', 'account-b')
    source = await world.enabledSource()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.dispose()
  })

  /** One event of the first account in the file that its consumer never managed to handle. */
  async function unhandledEvent(): Promise<string> {
    const refusing = new RecordingConsumer()
    const { subId } = await world.acquire(source, refusing, {
      onRow: () => {
        throw new Error('Not yet.')
      }
    })
    await eventually(() => expect(refusing.standing).toBe('active'))
    world.server.emit('a1')
    await eventually(() => expect(world.storedIds(subId)).toEqual(['a1']))
    return subId
  }

  it.each([
    ['a sign-out', null],
    ['a switch to another account', 'account-b']
  ])('reads and hands over none of its rows after %s', async (_name, next) => {
    const subId = await unhandledEvent()
    await world.inbox.usePrincipal(SERVER, next)

    const late = new RecordingConsumer()
    await expect(world.acquire(source, late)).rejects.toThrow(ENDED)
    world.inbox.dispatchToConsumers(subId)
    await settle()
    expect(late.rows).toEqual([])
    expect(late.standings).toEqual([])

    expect(await world.inbox.subscriptions(source)).toEqual([])
    expect((await world.inbox.sources()).map(({ principalKey }) => principalKey)).toEqual(
      next ? [next] : []
    )
    await expect(world.inbox.setSourceEnabled(source, true)).rejects.toThrow(ENDED)
    await expect(world.inbox.sourceChanged(source, 'server')).rejects.toThrow(ENDED)

    // The file's own check, for whatever gets past the inbox.
    const { store } = world
    expect(await store.source(source)).toBeNull()
    expect(await store.subscription(source, subId)).toBeNull()
    expect(await store.subscriptions(source)).toEqual([])
    expect(await store.setSourceEnabled(source, false)).toBeNull()
    expect(await store.pendingRows(source, late.consumerId, subId, 10, world.now)).toEqual([])
    expect(
      await store.hold(
        {
          subId,
          source,
          eventName: EVENT_NAME,
          arguments: {},
          consumerId: late.consumerId,
          maxAgeMs: null,
          refCount: 1
        },
        world.now
      )
    ).toBeNull()
    expect(world.storedIds(subId)).toEqual(['a1'])
  })

  it('stops handing over an event it was still trying to hand over', async () => {
    let tries = 0
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer, {
      onRow: () => {
        tries += 1
        throw new Error('Not yet.')
      }
    })
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.server.emit('a1')
    await eventually(() => expect(tries).toBeGreaterThan(0))
    const signingOut = world.inbox.usePrincipal(SERVER, null)
    const triedBefore = tries
    await signingOut
    await settle()
    expect(tries).toBe(triedBefore)
  })

  it('ends a consumer’s call that has an event in hand', async () => {
    let ended: boolean | null = null
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer, {
      onRow: (_row, signal) =>
        new Promise((resolve) => {
          ended = false
          signal.addEventListener('abort', () => {
            ended = true
            resolve()
          })
        })
    })
    await eventually(() => expect(consumer.standing).toBe('active'))
    world.server.emit('a1')
    await eventually(() => expect(ended).toBe(false))
    const signingOut = world.inbox.usePrincipal(SERVER, null)
    expect(ended).toBe(true)
    await signingOut
  })

  it('refuses a registration that was waiting its turn when the sign-in ended', async () => {
    await unhandledEvent()
    const late = new RecordingConsumer()
    const registering = world.acquire(source, late)
    const signingOut = world.inbox.usePrincipal(SERVER, null)
    await expect(registering).rejects.toThrow(ENDED)
    await signingOut
    await settle()
    expect(late.rows).toEqual([])
  })

  it('refuses a registration the file had already taken when the sign-in ended', async () => {
    const subId = await unhandledEvent()
    let signingOut: Promise<unknown> | null = null
    world.worker.controls.crashesOn = ({ op }) => {
      if (op === 'hold') {
        signingOut ??= world.inbox.usePrincipal(SERVER, null)
      }
      return false
    }
    const late = new RecordingConsumer()
    await expect(world.acquire(source, late)).rejects.toThrow(ENDED)
    await signingOut
    await settle()
    expect(late.rows).toEqual([])
    expect(world.storedSubscription(subId)).toMatchObject({ refCount: 0 })
  })

  it('takes a source of the same account from before it signed out for an ended one', async () => {
    await unhandledEvent()
    await world.inbox.usePrincipal(SERVER, null)
    const again = await world.signIn()
    expect(again).toMatchObject({ sourceId: source.sourceId, enabled: true })
    expect(again.generation).toBeGreaterThan(source.generation)
    const consumer = new RecordingConsumer()
    await expect(world.acquire(source, consumer)).rejects.toThrow(ENDED)
    expect(consumer.rows).toEqual([])
    await world.acquire(again, consumer)
    await eventually(() => expect(consumer.seen).toEqual(['a1']))
  })

  it('keeps a sign-in that is only said again', async () => {
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    expect(await world.signIn()).toMatchObject({ generation: source.generation })
    world.server.emit('a1')
    await eventually(() => expect(consumer.seen).toEqual(['a1']))
    expect(world.server.count('server/discover')).toBe(1)
  })

  it('reads nothing in the next run until the account is known to be signed in', async () => {
    const subId = await unhandledEvent()
    await world.restart()
    const consumer = new RecordingConsumer()
    await expect(world.acquire(source, consumer)).rejects.toThrow(ENDED)
    expect(await world.inbox.sources()).toEqual([])
    // Another account is the one signed in now.
    await world.signIn('account-b')
    await expect(world.acquire(source, consumer)).rejects.toThrow(ENDED)
    expect(await world.inbox.subscriptions(source)).toEqual([])
    expect(consumer.rows).toEqual([])
    expect(world.storedIds(subId)).toEqual(['a1'])
  })

  it('leaves the last of several switches standing', async () => {
    const [, , last] = await Promise.all([
      world.inbox.usePrincipal(SERVER, 'account-b'),
      world.inbox.usePrincipal(SERVER, null),
      world.inbox.usePrincipal(SERVER, 'account-b')
    ])
    expect((await world.inbox.sources()).map(({ principalKey }) => principalKey)).toEqual([
      'account-b'
    ])
    await world.acquire(last!, new RecordingConsumer())
    await expect(world.acquire(source, new RecordingConsumer('test:late'))).rejects.toThrow(ENDED)
  })

  describe('while its credential is still being fetched', () => {
    let hand = (): void => undefined
    let signals: AbortSignal[]

    beforeEach(() => {
      signals = []
    })

    /** The credential comes, still good, only once the test hands it over. */
    function holdBack(reason: 'open' | 'refresh'): void {
      world.onResolve = async (asked, signal) => {
        if (asked === reason && signals.length === 0) {
          signals.push(signal)
          await new Promise<void>((resolve) => {
            hand = resolve
          })
        }
      }
    }

    it.each([
      ['a sign-out', null],
      ['a switch to another account', 'account-b']
    ])('sends nothing at all after %s', async (_name, next) => {
      holdBack('open')
      const consumer = new RecordingConsumer()
      await world.acquire(source, consumer)
      await eventually(() => expect(signals).toHaveLength(1))
      const switching = world.inbox.usePrincipal(SERVER, next)
      expect(signals[0]?.aborted).toBe(true)
      await switching
      hand()
      await settle()
      expect(world.server.requests).toEqual([])
      expect(world.resolved).toEqual(['open'])
      expect(consumer.standings).toEqual([])
    })

    it('sends nothing when the credential and the sign-out come together', async () => {
      holdBack('open')
      await world.acquire(source, new RecordingConsumer())
      await eventually(() => expect(signals).toHaveLength(1))
      hand()
      await world.inbox.usePrincipal(SERVER, null)
      await settle()
      expect(world.server.requests).toEqual([])
    })

    it('does not repeat a refused request with a credential that comes after the sign-out', async () => {
      const consumer = new RecordingConsumer()
      await world.acquire(source, consumer)
      await eventually(() => expect(consumer.standing).toBe('active'))
      holdBack('refresh')
      const { tokens } = world.server
      tokens.delete('token-a')
      await eventually(() => expect(signals).toHaveLength(1))
      const requests = world.server.requests.length
      tokens.set('token-a', 'account-a')
      await world.inbox.usePrincipal(SERVER, null)
      expect(signals[0]?.aborted).toBe(true)
      hand()
      await settle()
      expect(world.server.requests).toHaveLength(requests)
    })
  })

  it('drops an open connection', async () => {
    world.server.delivery = ['push']
    const consumer = new RecordingConsumer()
    await world.acquire(source, consumer)
    await eventually(() => expect(world.server.openStreams).toBe(1))
    await world.inbox.usePrincipal(SERVER, null)
    await eventually(() => expect(world.server.openStreams).toBe(0))
    const requests = world.server.requests.length
    await settle()
    expect(world.server.requests).toHaveLength(requests)
  })
})
