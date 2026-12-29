import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  EVENT_NAME,
  eventually,
  InboxWorld,
  RecordingConsumer,
  settle
} from './mcp-event-inbox.test-fixture'
import { MCP_EVENT_MESSAGE_BYTES } from './mcp-event-response-limit'
import { REFRESH_TRIES } from './mcp-event-source-limits'
import type { McpEventSource } from './mcp-event-types'

const CURSOR_REFUSED = {
  code: -32_602,
  message: 'The cursor is not valid here',
  data: { reason: 'cursor_invalid' }
}

describe('how the event inbox answers a server that refuses', () => {
  let world: InboxWorld
  let consumer: RecordingConsumer
  let source: McpEventSource

  beforeEach(async () => {
    world = await InboxWorld.create()
    consumer = new RecordingConsumer()
    source = await world.enabledSource()
  })

  afterEach(() => world.dispose())

  async function subscribed(): Promise<string> {
    const { subId } = await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('active'))
    return subId
  }

  it('stops at forbidden, keeps it over a restart, and says why', async () => {
    const subId = await subscribed()
    world.server.intercept = ({ method }) =>
      method === 'events/poll' ? { code: -32_024, message: 'Access was revoked' } : null
    await eventually(() => expect(consumer.standing).toBe('forbidden'))
    const polls = world.server.count('events/poll')
    await settle()
    expect(world.server.count('events/poll')).toBe(polls)
    expect(world.storedSubscription(subId)).toMatchObject({
      state: 'forbidden',
      lastError: 'Access was revoked'
    })
    await world.restart()
    source = await world.signIn()
    const later = new RecordingConsumer()
    await world.acquire(source, later)
    await settle()
    expect(later.standings).toEqual([['forbidden', 'Access was revoked']])
    expect(world.server.count('events/poll')).toBe(polls)
  })

  it('tells a consumer that joins a stopped subscription so', async () => {
    await subscribed()
    world.server.intercept = ({ method }) =>
      method === 'events/poll' ? { code: -32_024, message: 'Access was revoked' } : null
    await eventually(() => expect(consumer.standing).toBe('forbidden'))
    const later = new RecordingConsumer('test:later')
    await world.acquire(source, later)
    expect(later.standings).toEqual([['forbidden', 'Access was revoked']])
    expect(consumer.standings.filter(([standing]) => standing === 'forbidden')).toHaveLength(1)
  })

  it('stops a push stream the server terminates as forbidden', async () => {
    world.server.delivery = ['push']
    await subscribed()
    world.server.terminate({ code: -32_024, message: 'Access was revoked' })
    await eventually(() => expect(consumer.standing).toBe('forbidden'))
    const streams = world.server.count('events/stream')
    await settle()
    expect(world.server.count('events/stream')).toBe(streams)
  })

  it.each([['poll'], ['push']] as const)(
    'takes a bare HTTP 403 while subscribed by %s as forbidden',
    async (mode) => {
      world.server.delivery = [mode]
      await subscribed()
      world.server.intercept = () => ({ status: 403 })
      if (mode === 'push') {
        world.server.terminate({ code: -32_603, message: 'Restarting' })
      }
      await eventually(() => expect(consumer.standing).toBe('forbidden'))
      const requests = world.server.requests.length
      await settle()
      expect(world.server.requests).toHaveLength(requests)
    }
  )

  it.each(['server', 'sign-in'] as const)(
    'tries a stopped subscription again once its %s changed',
    async (what) => {
      await subscribed()
      world.server.intercept = ({ method }) =>
        method === 'events/poll' ? { code: -32_024, message: 'Access was revoked' } : null
      await eventually(() => expect(consumer.standing).toBe('forbidden'))
      world.server.intercept = null
      await world.inbox.sourceChanged(source, what)
      await eventually(() => expect(consumer.standing).toBe('active'))
      world.server.emit('back')
      await eventually(() => expect(consumer.seen).toContain('back'))
    }
  )

  it('starts from now once when the cursor is refused, with one gap', async () => {
    const subId = await subscribed()
    world.server.emit('one')
    await eventually(() => expect(consumer.seen).toEqual(['one']))
    let refused = 0
    world.server.intercept = ({ method, params }) => {
      if (method !== 'events/poll' || params.cursor === null || refused > 0) {
        return null
      }
      refused += 1
      return CURSOR_REFUSED
    }
    await eventually(() => expect(consumer.seen).toEqual(['one', 'gap']))
    world.server.emit('two')
    await eventually(() => expect(consumer.seen).toEqual(['one', 'gap', 'two']))
    expect(world.storedSubscription(subId)).toMatchObject({ state: 'active' })
    expect(
      world.server.requests.filter(
        ({ method, params }) => method === 'events/poll' && params.cursor === null
      )
    ).toHaveLength(2)
  })

  it('ends as forbidden when a fresh cursor is refused too', async () => {
    const subId = await subscribed()
    world.server.intercept = ({ method, params }) =>
      method === 'events/poll' && params.cursor !== null ? CURSOR_REFUSED : null
    await eventually(() => expect(consumer.standing).toBe('forbidden'))
    const polls = world.server.count('events/poll')
    await settle()
    expect(world.server.count('events/poll')).toBe(polls)
    expect(consumer.seen).toEqual(['gap'])
    expect(world.storedSubscription(subId)).toMatchObject({ state: 'forbidden' })
  })

  it('pauses on arguments the server rejects', async () => {
    world.server.intercept = ({ method }) =>
      method === 'events/poll' ? { code: -32_602, message: 'state must be text' } : null
    await world.acquire(source, consumer, { arguments: { state: 1 } })
    await eventually(() => expect(consumer.standings).toEqual([['paused', 'state must be text']]))
  })

  it('stops when the server no longer has the event', async () => {
    await subscribed()
    world.server.eventNames = ['knotport.other.changed']
    await eventually(() => expect(consumer.standing).toBe('not_found'))
    const requests = world.server.requests.length
    await settle()
    expect(world.server.requests).toHaveLength(requests)
  })

  it.each([
    ['offers no events', { offersEvents: false }],
    ['predates discovery', { legacy: true }],
    ['is not there', { intercept: () => ({ status: 404 }) }],
    ['takes no messages', { intercept: () => ({ status: 405 }) }],
    ['knows no messages', { intercept: () => ({ status: 501 }) }]
  ])('leaves a server alone for a day when it %s', async (_name, how) => {
    Object.assign(world.server, how)
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('unsupported'))
    const requests = world.server.requests.length
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(await world.store.source(source)).toMatchObject({ supported: false })
    await world.restart()
    source = await world.signIn()
    const later = new RecordingConsumer()
    await world.acquire(source, later)
    await settle()
    expect(later.standing).toBe('unsupported')
    expect(world.server.requests).toHaveLength(requests)
  })

  /** What the server answers from now on for these, though it was found to offer events. */
  const goneFor =
    (methods: string[], status: number): InboxWorld['server']['intercept'] =>
    ({ method }) =>
      methods.includes(method) ? { status } : null

  async function staysAlone(requests: number): Promise<void> {
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(await world.store.source(source)).toMatchObject({ supported: false })
    // The day goes on over a restart.
    await world.restart()
    source = await world.signIn()
    const later = new RecordingConsumer()
    await world.acquire(source, later)
    await settle()
    expect(later.standing).toBe('unsupported')
    expect(world.server.requests).toHaveLength(requests)
  }

  it.each([[404], [405], [501]])(
    'leaves a server alone for a day when it answers %i to its first events request',
    async (status) => {
      world.server.intercept = goneFor(['events/list', 'events/poll'], status)
      await world.acquire(source, consumer)
      await eventually(() => expect(consumer.standing).toBe('unsupported'))
      expect(world.server.count('server/discover')).toBe(1)
      await staysAlone(2)
    }
  )

  it.each([
    ['poll', 404],
    ['poll', 405],
    ['poll', 501],
    ['push', 404]
  ] as const)(
    'stops every subscription there when one followed by %s finds it gone (%i)',
    async (mode, status) => {
      world.server.eventNames = [EVENT_NAME, 'knotport.other.changed']
      world.server.delivery = [mode]
      const other = new RecordingConsumer('test:other')
      await subscribed()
      await world.acquire(source, other, { eventName: 'knotport.other.changed' })
      await eventually(() => expect(other.standing).toBe('active'))
      const polls = (): number => world.server.count('events/poll')
      const [discovered, polled] = [world.server.count('server/discover'), polls()]
      world.server.intercept = goneFor(['events/list', 'events/poll', 'events/stream'], status)
      if (mode === 'push') {
        world.server.terminate({ code: -32_603, message: 'Restarting' })
      }
      await eventually(() => {
        expect(consumer.standing).toBe('unsupported')
        expect(other.standing).toBe('unsupported')
      })
      expect(consumer.standings.map(([standing]) => standing)).toEqual(['active', 'unsupported'])
      // Each may have had one on its way; nobody asked again, or for the server anew.
      if (mode === 'poll') {
        expect(polls()).toBeLessThanOrEqual(polled + 4)
      }
      expect(world.server.count('server/discover')).toBe(discovered)
      await staysAlone(world.server.requests.length)
    }
  )

  it('does not try again by itself what waited while another found the server gone', async () => {
    world.timing = { ...world.timing, retryBaseMs: 400 }
    await world.restart()
    source = await world.enabledSource()
    world.server.eventNames = [EVENT_NAME, 'knotport.other.changed']
    world.server.intercept = goneFor(['events/list'], 503)
    const listed = (): number => world.server.count('events/list')
    // The one waits 200 ms, the other 400.
    world.random = () => (listed() === 1 ? 0 : 1)
    await world.acquire(source, consumer)
    await eventually(() => expect(listed()).toBe(1))
    await settle(20)
    const other = new RecordingConsumer('test:other')
    await world.acquire(source, other, { eventName: 'knotport.other.changed' })
    await eventually(() => expect(listed()).toBe(2))
    world.server.intercept = goneFor(['events/list'], 404)
    await eventually(() => expect(consumer.standing).toBe('unsupported'))
    const requests = world.server.requests.length
    await eventually(() => expect(other.standing).toBe('unsupported'))
    await settle()
    expect(world.server.requests).toHaveLength(requests)
  })

  it('asks an unsupported server again when the day is over or its settings changed', async () => {
    world.server.offersEvents = false
    await world.acquire(source, consumer)
    await eventually(() => expect(consumer.standing).toBe('unsupported'))
    world.server.offersEvents = true
    // Another sign-in is neither.
    const requests = world.server.requests.length
    await world.inbox.sourceChanged(source, 'sign-in')
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(consumer.standing).toBe('unsupported')
    await world.inbox.sourceChanged(source, 'server')
    await eventually(() => expect(consumer.standing).toBe('active'))
    expect(await world.store.source(source)).toMatchObject({ supported: true })

    world.server.offersEvents = false
    world.timing = { ...world.timing, reprobeMs: 60 }
    await world.restart()
    source = await world.signIn()
    const later = new RecordingConsumer()
    await world.acquire(source, later)
    await eventually(() => expect(later.standing).toBe('unsupported'))
    world.server.offersEvents = true
    await eventually(() => expect(later.standing).toBe('active'))
  })

  it('fetches the credential again once on a 401 and goes on', async () => {
    await subscribed()
    world.server.tokens.clear()
    world.server.tokens.set('token-a2', 'account-a')
    world.onResolve = (reason) => {
      if (reason === 'refresh') {
        world.signedIn = { token: 'token-a2', principalKey: 'account-a' }
      }
    }
    world.server.emit('after refresh')
    await eventually(() => expect(consumer.seen).toEqual(['after refresh']))
    expect(world.resolved.filter((reason) => reason === 'refresh')).toHaveLength(1)
    expect(consumer.standing).toBe('active')
  })

  it.each([
    ['the new credential is refused too', false],
    ['there is no longer a sign-in', true]
  ])('needs a sign-in when %s', async (_name, signedOut) => {
    const subId = await subscribed()
    world.server.tokens.clear()
    if (signedOut) {
      world.onResolve = () => {
        world.signedIn = null
      }
    }
    await eventually(() => expect(consumer.standing).toBe('needs_sign_in'))
    const requests = world.server.requests.length
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(world.resolved.filter((reason) => reason === 'refresh')).toHaveLength(1)
    expect(world.storedSubscription(subId)).toMatchObject({ state: 'needs_sign_in' })
  })

  it.each([['application/json'], ['text/event-stream']])(
    'needs a sign-in when the second refusal is a %s answer too large to read',
    async (type) => {
      const subId = await subscribed()
      const body = 'x'.repeat(MCP_EVENT_MESSAGE_BYTES)
      world.server.intercept = () => ({ status: 401, headers: { 'content-type': type }, body })
      await eventually(() => expect(consumer.standing).toBe('needs_sign_in'))
      expect(world.resolved.filter((reason) => reason === 'refresh')).toHaveLength(1)
      expect(consumer.rows).toEqual([])
      expect(world.storedSubscription(subId)).toMatchObject({ state: 'needs_sign_in' })
    }
  )

  it('goes on by itself once the credential can be renewed again', async () => {
    await subscribed()
    world.server.tokens.clear()
    world.server.tokens.set('token-a2', 'account-a')
    let failed = 0
    world.onResolve = (reason) => {
      if (reason === 'refresh') {
        if (failed < 3) {
          failed += 1
          throw new TypeError('no network')
        }
        world.signedIn = { token: 'token-a2', principalKey: 'account-a' }
      }
    }
    world.server.emit('after refresh')
    await eventually(() => expect(consumer.seen).toEqual(['after refresh']))
    expect(failed).toBe(3)
    expect(consumer.standings.every(([standing]) => standing === 'active')).toBe(true)
  })

  it('needs a sign-in when the credential cannot be renewed for long', async () => {
    const subId = await subscribed()
    world.server.tokens.clear()
    world.onResolve = (reason) => {
      if (reason === 'refresh') {
        throw new TypeError('no network')
      }
    }
    await eventually(() => expect(consumer.standing).toBe('needs_sign_in'))
    const requests = world.server.requests.length
    await settle()
    expect(world.server.requests).toHaveLength(requests)
    expect(world.resolved.filter((reason) => reason === 'refresh')).toHaveLength(REFRESH_TRIES)
    expect(world.storedSubscription(subId)).toMatchObject({
      state: 'needs_sign_in',
      lastError: 'The sign-in could not be renewed.'
    })
  })

  it('waits as long as a 429 asks before any other request', async () => {
    await subscribed()
    world.server.intercept = () => ({ status: 429, headers: { 'retry-after': '1' } })
    const before = world.server.requests.length
    await eventually(() => expect(world.server.requests.length).toBeGreaterThan(before))
    const requests = world.server.requests.length
    world.server.intercept = null
    await settle(500)
    expect(world.server.requests).toHaveLength(requests)
    world.server.emit('after the wait')
    await eventually(() => expect(consumer.seen).toEqual(['after the wait']))
    expect(consumer.standing).toBe('active')
  })

  it('does not take a throttled first connection for an older server', async () => {
    world.server.intercept = () => ({ status: 429, headers: { 'retry-after': '1' } })
    await world.acquire(source, consumer)
    await settle()
    world.server.intercept = null
    expect((await world.store.source(source))?.supported).toBeNull()
    await eventually(() => expect(consumer.standing).toBe('active'))
  })

  it('retries a failing server with growing waits', async () => {
    world.server.intercept = () => ({ status: 503 })
    await world.acquire(source, consumer)
    await settle(300)
    const failed = world.server.requests.length
    expect(failed).toBeGreaterThan(2)
    // Waits of 5, 10, 20, then 40 ms, each at least half as long.
    expect(failed).toBeLessThan(20)
    world.server.intercept = null
    await eventually(() => expect(consumer.standing).toBe('active'))
  })
})
