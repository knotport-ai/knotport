// Following the signed-in account's own event server, over the real inbox, file and MCP client.
import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_NETWORK_EVENTS, CloudEvents, type CloudEventsDeps } from './cloud-events'
import { cloudEventServer, type CloudEventAccount } from './cloud-event-account'
import type { McpEventConnection } from './mcp-event-connection'
import { eventually, InboxWorld, settle } from './mcp-event-inbox.test-fixture'

const [NEGOTIATION, GRANT] = CLOUD_NETWORK_EVENTS

describe('CloudEvents', () => {
  let world: InboxWorld
  let events: CloudEvents | null = null
  let account: CloudEventAccount | null
  /** The organization's policy no longer allows it. */
  let blocked: boolean
  /** Runs before each credential is handed over. */
  let onConnect: ((signal: AbortSignal) => Promise<void>) | null
  const changed = vi.fn()
  const accountTold = vi.fn()

  beforeEach(async () => {
    world = await InboxWorld.create()
    world.server.eventNames = [...CLOUD_NETWORK_EVENTS]
    world.server.tokens.set('token-b', 'account-b')
    account = accountOf('account-a')
    blocked = false
    onConnect = null
    changed.mockReset()
    accountTold.mockReset()
  })

  afterEach(async () => {
    events?.stop()
    events = null
    await world.dispose()
    vi.restoreAllMocks()
  })

  /** Each time someone signs in is another sign-in, also of the same account. */
  let signIns = 0
  function accountOf(userId: string): CloudEventAccount {
    signIns += 1
    return { apiBaseUrl: 'https://cloud.example', userId, profileId: 'profile-1', signIn: signIns }
  }

  function start(deps: Partial<CloudEventsDeps> = {}): CloudEvents {
    events = new CloudEvents({
      inbox: world.inbox,
      account: () => Promise.resolve(blocked ? null : account),
      holds: ({ signIn }) => !blocked && account?.signIn === signIn,
      connections:
        ({ userId }) =>
        async (_source, _reason, signal): Promise<McpEventConnection | null> => {
          await onConnect?.(signal)
          return {
            url: world.server.url,
            headers: { authorization: `Bearer token-${userId.at(-1)}` },
            principalKey: userId
          }
        },
      whenNetworkReady: Promise.resolve(),
      enabled: true,
      onNetworkChanged: changed,
      onAccountChanged: accountTold,
      ...deps
    })
    return events
  }

  async function following(deps: Partial<CloudEventsDeps> = {}): Promise<CloudEvents> {
    const started = start(deps)
    await eventually(() => expect(started.following).toBe(true))
    changed.mockClear()
    return started
  }

  /** What was asked for after this, by whom. */
  function requestsSince(): () => (string | null)[] {
    const before = world.server.requests.length
    return () => world.server.requests.slice(before).map((request) => request.account)
  }

  it('is on with the sign-in and asks for both kinds of change, unfiltered', async () => {
    await following()
    const polled = world.server.requests.filter(({ method }) => method === 'events/poll')
    expect(new Set(polled.map(({ params }) => params.name))).toEqual(new Set(CLOUD_NETWORK_EVENTS))
    const [source] = await world.inbox.sources()
    expect(source).toMatchObject({
      kind: 'knotport-cloud',
      principalKey: 'account-a',
      enabled: true
    })
    const subs = await world.inbox.subscriptions(source!)
    expect(subs.map((sub) => [sub.arguments, sub.maxAgeMs])).toEqual([
      [{}, 300_000],
      [{}, 300_000]
    ])
  })

  it('says something changed for an event and for a gap, and for a burst only twice', async () => {
    await following()
    // Those from the start are over.
    await settle(2_100)
    changed.mockClear()
    for (let count = 0; count < 12; count += 1) {
      world.server.emit(`event-${count}`)
    }
    await eventually(() => expect(changed).toHaveBeenCalledTimes(1))
    await settle(1_300)
    expect(changed).toHaveBeenCalledTimes(2)
    changed.mockClear()
    world.server.moveOn()
    world.server.forgetHistory()
    world.server.emit('too old', { ageMs: 60 * 60_000 })
    await eventually(() => expect(changed).toHaveBeenCalled())
    // It is told that something changed, and never what.
    expect(changed.mock.calls.flat()).toEqual([])
  })

  it('looks again once the server takes the subscription, for what changed before', async () => {
    start()
    await eventually(() => expect(changed).toHaveBeenCalled())
  })

  it('sends nothing for the account from the moment a sign-out starts', async () => {
    const cloud = await following()
    const { signedIn } = cloud
    world.server.emit('just before')
    const since = requestsSince()
    cloud.signOutStarted()
    // Before anything is waited for, as the session is revoked right after.
    expect(signedIn?.aborted).toBe(true)
    expect(cloud.signedIn).toBeNull()
    expect(cloud.following).toBe(false)
    const notices = changed.mock.calls.length
    account = null
    cloud.signOutFinished()
    world.server.emit('after')
    await settle(1_300)
    // One already on its way may still arrive.
    expect(since().length).toBeLessThanOrEqual(CLOUD_NETWORK_EVENTS.length)
    const quiet = requestsSince()
    await settle()
    expect(quiet()).toEqual([])
    expect(changed).toHaveBeenCalledTimes(notices)
  })

  it('lets go of the credential with the sign-in', async () => {
    const connectWith = vi.spyOn(world.inbox, 'connectWith')
    const cloud = await following()
    const [source] = await world.inbox.sources()
    cloud.signOutStarted()
    const [kind, resolver] = connectWith.mock.lastCall!
    expect(kind).toBe('knotport-cloud')
    await expect(resolver(source, 'open', new AbortController().signal)).resolves.toBeNull()
  })

  it('does not come back while the sign-out is still under way', async () => {
    const cloud = await following()
    cloud.signOutStarted()
    await settle()
    const since = requestsSince()
    // Such as a refresh that ends meanwhile, with the account still there.
    cloud.accountChanged()
    await settle()
    expect(cloud.signedIn).toBeNull()
    expect(since()).toEqual([])
    // It failed: the account is still signed in.
    cloud.signOutFinished()
    await eventually(() => expect(cloud.following).toBe(true))
  })

  it('does not use a credential that was still being fetched when the sign-out began', async () => {
    let handOver = (): void => undefined
    let asked: AbortSignal | undefined
    onConnect = (signal) => {
      asked = signal
      return new Promise((resolve) => {
        handOver = resolve
      })
    }
    const cloud = start()
    await eventually(() => expect(asked).toBeDefined())
    cloud.signOutStarted()
    expect(asked?.aborted).toBe(true)
    handOver()
    await settle()
    expect(world.server.requests).toEqual([])
  })

  it('goes on as the other account alone after a switch, and keeps each one’s place', async () => {
    const cloud = await following()
    const { signedIn } = cloud
    account = accountOf('account-b')
    cloud.accountChanged()
    expect(signedIn?.aborted).toBe(true)
    await eventually(() => expect(cloud.following).toBe(true))
    await settle(1_100)
    changed.mockClear()
    const since = requestsSince()
    world.server.emit('for a', { account: 'account-a' })
    await settle()
    expect(changed).not.toHaveBeenCalled()
    expect(new Set(since())).toEqual(new Set(['account-b']))
    // What the first account missed is there for its return, as one more notice.
    account = accountOf('account-a')
    cloud.accountChanged()
    await eventually(() => expect(cloud.following).toBe(true))
    const [source] = await world.inbox.sources()
    const [sub] = await world.inbox.subscriptions(source!)
    await eventually(() => expect(world.storedIds(sub!.subId)).toContain('for a'))
  })

  it('changes nothing when the same account is only refreshed', async () => {
    const cloud = await following()
    const { signedIn } = cloud
    const connects = world.server.count('server/discover')
    cloud.accountChanged()
    cloud.accountChanged()
    await settle()
    expect(cloud.signedIn).toBe(signedIn)
    expect(signedIn?.aborted).toBe(false)
    expect(world.server.count('server/discover')).toBe(connects)
  })

  it('ends at once when the policy no longer allows it, and comes back when it does', async () => {
    const cloud = await following()
    const { signedIn } = cloud
    blocked = true
    // Not a sign-in or a sign-out: only the time has passed.
    cloud.signInChanged()
    expect(signedIn?.aborted).toBe(true)
    await settle()
    expect(cloud.signedIn).toBeNull()
    const since = requestsSince()
    await settle()
    expect(since()).toEqual([])
    blocked = false
    cloud.signInChanged()
    await eventually(() => expect(cloud.following).toBe(true))
    expect(accountTold).toHaveBeenCalledTimes(2)
  })

  it('starts anew when the same account signs in again, after its credential was refused twice', async () => {
    const cloud = await following()
    const { signedIn } = cloud
    world.server.tokens.delete('token-a')
    const standings = async (): Promise<string[]> => {
      const [source] = await world.inbox.sources()
      return (await world.inbox.subscriptions(source!)).map(({ state }) => state)
    }
    await eventually(async () =>
      expect(await standings()).toEqual(['needs_sign_in', 'needs_sign_in'])
    )
    // Its token is renewed or its organization read again: still the same sign-in, and still refused.
    cloud.signInChanged()
    await settle()
    expect(cloud.signedIn).toBe(signedIn)
    expect(cloud.following).toBe(false)

    world.server.tokens.set('token-a', 'account-a')
    account = accountOf('account-a')
    cloud.accountChanged()
    expect(signedIn?.aborted).toBe(true)
    await eventually(() => expect(cloud.following).toBe(true))
    changed.mockClear()
    world.server.emit('after')
    await eventually(() => expect(changed).toHaveBeenCalled())
    expect(accountTold).toHaveBeenCalledTimes(1)
  })

  it('asks again for what needed a sign-in once the account changed otherwise', async () => {
    const cloud = await following()
    world.server.tokens.delete('token-a')
    await eventually(async () => {
      const [source] = await world.inbox.sources()
      const subs = await world.inbox.subscriptions(source!)
      expect(subs.map(({ state }) => state)).toEqual(['needs_sign_in', 'needs_sign_in'])
    })
    await settle()
    world.server.tokens.set('token-a', 'account-a')
    cloud.accountChanged()
    await eventually(() => expect(cloud.following).toBe(true))
  })

  it.each([
    ['where events are off', { enabled: false }],
    ['with a server that offers none', { enabled: true }]
  ])('says that the account changed, %s', async (_name, { enabled }) => {
    world.server.offersEvents = false
    const cloud = start({ enabled })
    await settle()
    // Whoever is signed in at the start is no change.
    expect(accountTold).not.toHaveBeenCalled()
    account = accountOf('account-b')
    cloud.accountChanged()
    cloud.accountChanged()
    await eventually(() => expect(accountTold).toHaveBeenCalledTimes(1))
    cloud.signOutStarted()
    await settle()
    // Reading again now would only be one more request as the account that is leaving.
    expect(accountTold).toHaveBeenCalledTimes(1)
    account = null
    cloud.signOutFinished()
    await settle()
    expect(accountTold).toHaveBeenCalledTimes(2)
    cloud.signInChanged()
    await settle()
    expect(accountTold).toHaveBeenCalledTimes(2)
  })

  it('goes by the last change when another comes while the sign-in is read', async () => {
    const reads: ((found: CloudEventAccount | null) => void)[] = []
    const cloud = start({
      enabled: false,
      account: () => new Promise((resolve) => reads.push(resolve))
    })
    await eventually(() => expect(reads).toHaveLength(1))
    const first = account
    account = accountOf('account-b')
    cloud.accountChanged()
    reads[1]!(account)
    await settle()
    const { signedIn } = cloud
    expect(signedIn?.aborted).toBe(false)
    reads[0]!(first)
    await settle()
    expect(cloud.signedIn).toBe(signedIn)

    // Nor is one taken up that was read before a sign-out began, or that no longer holds.
    account = accountOf('account-a')
    cloud.accountChanged()
    cloud.signOutStarted()
    reads[2]!(account)
    await settle()
    expect(cloud.signedIn).toBeNull()
    cloud.signOutFinished()
    const read = account
    account = accountOf('account-a')
    reads[3]!(read)
    await settle()
    expect(cloud.signedIn).toBeNull()
  })

  it('ends when the sign-in can no longer be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let readable = true
    const cloud = await following({
      account: async () => {
        if (!readable) {
          throw new Error('unreadable')
        }
        return account
      }
    })
    readable = false
    account = accountOf('account-a')
    cloud.accountChanged()
    await settle()
    expect(cloud.signedIn).toBeNull()
    await settle()
    const since = requestsSince()
    await settle()
    expect(since()).toEqual([])
  })

  it('leaves a server without events alone and says it is not following', async () => {
    world.server.legacy = true
    const cloud = start()
    await eventually(async () => {
      const [source] = await world.inbox.sources()
      expect(source?.supported).toBe(false)
    })
    await settle()
    const since = requestsSince()
    cloud.accountChanged()
    await settle()
    expect(since()).toEqual([])
    expect(cloud.following).toBe(false)
    // Whoever waits for a change still knows whose sign-in it is.
    expect(cloud.signedIn?.aborted).toBe(false)
    expect(changed).not.toHaveBeenCalled()
  })

  it('asks a server that refused again after a new sign-in or start, not by itself', async () => {
    world.server.intercept = ({ method }) =>
      method === 'events/poll' ? { code: -32_024, message: 'Not for you' } : null
    const cloud = start()
    const refused = async (): Promise<void> => {
      const [source] = await world.inbox.sources()
      const subs = await world.inbox.subscriptions(source!)
      expect(subs.map(({ state }) => state)).toEqual(['forbidden', 'forbidden'])
    }
    await eventually(refused)
    await settle()
    const since = requestsSince()
    await settle()
    expect(since()).toEqual([])
    world.server.intercept = null
    cloud.accountChanged()
    await eventually(() => expect(cloud.following).toBe(true))

    world.server.intercept = () => ({ status: 403 })
    await eventually(refused)
    cloud.stop()
    await world.restart()
    world.server.intercept = null
    await following()
  })

  it('leaves a server without events alone for its day, also when it had refused one kind before', async () => {
    const sourceNow = async () => (await world.inbox.sources())[0]!
    world.server.intercept = ({ method, params }) =>
      method === 'events/poll' && params.name === NEGOTIATION ? { status: 403 } : null
    const cloud = start()
    await eventually(async () => {
      const subs = await world.inbox.subscriptions(await sourceNow())
      expect(new Map(subs.map(({ eventName, state }) => [eventName, state]))).toEqual(
        new Map([
          [NEGOTIATION, 'forbidden'],
          [GRANT, 'active']
        ])
      )
    })
    world.server.intercept = ({ method }) => (method === 'events/poll' ? { status: 404 } : null)
    await eventually(async () => expect((await sourceNow()).supported).toBe(false))
    await settle()
    world.server.intercept = null

    const since = requestsSince()
    cloud.accountChanged()
    await settle()
    cloud.stop()
    await world.restart()
    const next = start()
    await eventually(async () => {
      const subs = await world.inbox.subscriptions(await sourceNow())
      expect(subs.map(({ state }) => state)).toEqual(['active', 'active'])
    })
    await settle()
    expect(since()).toEqual([])
    expect(next.following).toBe(false)
    expect((await sourceNow()).supported).toBe(false)

    next.stop()
    world.aheadMs = world.timing.reprobeMs
    await world.restart()
    await following()
  })

  it('makes no connection and no file when it is switched off, and still knows the sign-in', async () => {
    const cloud = start({ enabled: false })
    await settle()
    const first = cloud.signedIn
    expect(first?.aborted).toBe(false)
    account = accountOf('account-b')
    cloud.accountChanged()
    expect(first?.aborted).toBe(true)
    await settle()
    expect(cloud.signedIn?.aborted).toBe(false)
    cloud.signOutStarted()
    await settle()
    expect(world.server.requests).toEqual([])
    expect(existsSync(world.path)).toBe(false)
  })

  it('waits for the network, and takes who is signed in then', async () => {
    const network = Promise.withResolvers<void>()
    const cloud = start({ whenNetworkReady: network.promise })
    cloud.accountChanged()
    await settle()
    expect(world.server.requests).toEqual([])
    account = accountOf('account-b')
    network.resolve()
    await eventually(() => expect(cloud.following).toBe(true))
    expect(new Set(world.server.requests.map((request) => request.account))).toEqual(
      new Set(['account-b'])
    )
  })

  it('starts nothing while quitting, though it still ends', async () => {
    let quitting = false
    const cloud = await following({ isFenced: () => quitting })
    const { signedIn } = cloud
    quitting = true
    account = accountOf('account-b')
    cloud.accountChanged()
    expect(signedIn?.aborted).toBe(true)
    await settle()
    const since = requestsSince()
    await settle()
    expect(since()).toEqual([])
  })

  it('tries again when the inbox could not take the sign-in, and stops trying at the end', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const use = vi.spyOn(world.inbox, 'usePrincipal').mockRejectedValueOnce(new Error('busy'))
    await following()
    expect(use.mock.calls.length).toBeGreaterThan(1)
    expect(warn.mock.calls.flat()).toContain(
      '[mcp-events] Knotport Cloud events could not be followed:'
    )

    events?.signOutStarted()
    use.mockClear()
    use.mockImplementation((_server, principal) =>
      principal ? Promise.reject(new Error('busy')) : Promise.resolve(null)
    )
    events?.signOutFinished()
    await eventually(() => expect(use).toHaveBeenCalled())
    events?.stop()
    use.mockClear()
    await settle(1_200)
    expect(use).not.toHaveBeenCalled()
  })

  it('is no sign-out when the host quits: the next start goes on from the same place', async () => {
    const cloud = await following()
    await world.inbox.saveCursors()
    cloud.stop()
    await settle()
    // The inbox may go on a little longer; the account is still signed in to it.
    expect(await world.inbox.sources()).toMatchObject([{ principalKey: 'account-a' }])
    await world.restart()
    world.server.emit('while away')
    await following()
    const [source] = await world.inbox.sources()
    const subs = await world.inbox.subscriptions(source!)
    const sub = subs.find(({ eventName }) => eventName === NEGOTIATION)
    await eventually(() => expect(world.storedIds(sub!.subId)).toContain('while away'))
    // Nothing is told once it has stopped.
    cloud.accountChanged()
    expect(cloud.signedIn).toBeNull()
  })

  it('names its server by address, so another address is another source', () => {
    expect(cloudEventServer(accountOf('account-a'))).toEqual({
      kind: 'knotport-cloud',
      serverId: 'https://cloud.example'
    })
  })
})
