import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountIdSchema } from '../../shared/conversations/people'
import { CONTACT_PROFILE_READ_MS } from './contact-profile-read'
import { PeopleService, TICK_MS } from './people-service'
import { peopleSyncClient } from './people-sync-client'

const AVA = AccountIdSchema.parse('acct_ava')
const BEN = AccountIdSchema.parse('acct_ben')
const CY = AccountIdSchema.parse('acct_cy')
const PERMISSIONS = `/contacts/${BEN}/permissions`

/** Ava's account on the service, which any of her devices may change. */
function makeService() {
  const server: {
    cardAccess: boolean | undefined
    contacts: string[]
    card: object | undefined
    refuse: Map<string, [number, string]>
    hold: Map<string, Promise<void>>
    heartbeats: number
    onSave: () => void
  } = {
    cardAccess: true,
    contacts: [BEN],
    card: { headline: 'Hydrology researcher', focusAreas: ['Flood sensing', 'Low-power radio'] },
    /** Status and code answered for a path instead of its usual answer. */
    refuse: new Map(),
    hold: new Map(),
    heartbeats: 0,
    onSave: () => {}
  }
  const summary = (id: string) => ({ accountId: id, displayName: id, createdAt: '2026-12-01' })
  const permissions = () => ({
    accountId: BEN,
    agentAccess: true,
    cardAccess: server.cardAccess,
    updatedAt: null
  })
  const answer = (method: string, path: string, body: string | null): unknown => {
    switch (path) {
      case '/auth/me':
        if (method === 'PATCH') {
          server.onSave()
        }
        return { ...summary(AVA), ...(server.card ? { profileCard: server.card } : {}) }
      case '/contacts':
        return { contacts: server.contacts.map(summary) }
      case '/contacts/requests':
        return { requests: [] }
      case '/contacts/permissions':
        return { people: server.cardAccess === false ? [permissions()] : [] }
      case PERMISSIONS:
        if (body) {
          server.cardAccess = JSON.parse(body).cardAccess
        }
        return permissions()
      case `/contacts/${BEN}`:
        server.contacts = []
        return {}
      case '/presence/heartbeat':
        server.heartbeats += 1
        return {}
      default:
        return { accounts: [] }
    }
  }
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.replace('/v1/cloud', '')
    const body = init?.body ? String(init.body) : null
    const refusal = server.refuse.get(path)
    const value = refusal ? { errorCode: refusal[1] } : answer(init?.method ?? 'GET', path, body)
    await server.hold.get(path)
    return Response.json(value, { status: refusal?.[0] ?? 200 })
  }
  const account: { id: string | null } = { id: AVA }
  const people = new PeopleService({
    client: peopleSyncClient(fetch),
    account: () => account.id,
    withAuth: async (call) => ({
      status: 'ok',
      value: await call({ baseUrl: 'https://sync.example', accessToken: 'token' })
    }),
    onChanged: () => {}
  })
  people.accountChanged()
  const read = () => people.readProfileForContact(AVA, BEN)
  return { server, people, account, read }
}

describe('what a contact may read about the owner, asked of the service', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is the card as it stands, while the contact may see it', async () => {
    const { read } = makeService()
    expect(await read()).toMatchObject({
      status: 'shared',
      profile: {
        headline: 'Hydrology researcher',
        focusAreas: ['Flood sensing', 'Low-power radio']
      }
    })
  })

  it('follows another device that turns the card off, before this one hears of it', async () => {
    const { server, people, read } = makeService()
    await vi.advanceTimersByTimeAsync(0)
    expect((await read()).status).toBe('shared')

    server.cardAccess = false
    expect(people.snapshot()).not.toHaveProperty('cardAccess')
    expect(await read()).toEqual({ status: 'withheld' })
  })

  it('follows another device that deletes one fact from the card', async () => {
    const { server, read } = makeService()
    await vi.advanceTimersByTimeAsync(0)
    await read()

    server.card = { headline: 'Hydrology researcher', focusAreas: ['Flood sensing'] }
    expect(await read()).toMatchObject({ profile: { focusAreas: ['Flood sensing'] } })
    server.card = undefined
    expect(await read()).toEqual({ status: 'withheld' })
  })

  it.each(['/auth/me', '/contacts', PERMISSIONS])(
    'allows nothing when %s fails, although it answered before and heartbeats still do',
    async (path) => {
      const { server, people, read } = makeService()
      await vi.advanceTimersByTimeAsync(0)
      expect((await read()).status).toBe('shared')

      server.refuse.set(path, [503, 'server_error'])
      const beats = server.heartbeats
      await vi.advanceTimersByTimeAsync(TICK_MS)
      expect(server.heartbeats).toBeGreaterThan(beats)
      expect(people.snapshot()).toMatchObject({ status: 'ready', reachable: true })
      expect(await read()).toEqual({ status: 'unverified' })

      server.refuse.clear()
      expect((await read()).status).toBe('shared')
    }
  )

  it.each<[string, (server: ReturnType<typeof makeService>['server']) => void]>([
    ['they are no longer a contact', (server) => (server.contacts = [])],
    [
      'the service knows nothing of them',
      (s) => s.refuse.set(PERMISSIONS, [404, 'contact_not_found'])
    ],
    [
      'this device waits for approval',
      (s) => s.refuse.set('/contacts', [403, 'DEVICE_PENDING_REVIEW'])
    ],
    ['the service does not say the card is open', (server) => (server.cardAccess = undefined)],
    ['the profile says nothing', (server) => (server.card = undefined)]
  ])('is withheld when %s', async (_, change) => {
    const { server, read } = makeService()
    change(server)
    expect(await read()).toEqual({ status: 'withheld' })
  })

  it('stops waiting for a service that does not answer', async () => {
    const { server, read } = makeService()
    server.hold.set(PERMISSIONS, new Promise(() => {}))
    const reading = read()
    await vi.advanceTimersByTimeAsync(CONTACT_PROFILE_READ_MS)
    expect(await reading).toEqual({ status: 'unverified' })
  })

  describe('while this computer changes it too', () => {
    /** A question whose account and permission answers are in, and whose contact list is still out. */
    async function askWithSlowContacts() {
      const service = makeService()
      await vi.advanceTimersByTimeAsync(0)
      let release = () => {}
      service.server.hold.set('/contacts', new Promise((resolve) => (release = resolve)))
      const reading = service.read()
      await vi.advanceTimersByTimeAsync(0)
      service.server.hold.clear()
      return { ...service, reading, release }
    }

    it('answers with the card as saved here meanwhile, never the one from before', async () => {
      const { server, people, reading, release } = await askWithSlowContacts()
      const shorter = { headline: 'Hydrology researcher', focusAreas: ['Flood sensing'] }
      server.onSave = () => (server.card = shorter)
      expect((await people.updateAccountProfile({ about: 'Rivers.' })).ok).toBe(true)
      release()
      expect(await reading).toMatchObject({
        status: 'shared',
        profile: { focusAreas: ['Flood sensing'] }
      })
    })

    it('withholds from a contact removed here meanwhile', async () => {
      const { people, reading, release } = await askWithSlowContacts()
      expect((await people.remove(BEN)).ok).toBe(true)
      release()
      expect(await reading).toEqual({ status: 'withheld' })
    })

    it('withholds once sharing was turned off here meanwhile', async () => {
      const { people, reading, release } = await askWithSlowContacts()
      await people.setPermissions(BEN, { cardAccess: false })
      release()
      expect(await reading).toEqual({ status: 'withheld' })
    })

    it.each<[string, string, (people: PeopleService) => Promise<unknown>]>([
      ['save', '/auth/me', (people) => people.updateAccountProfile({ about: 'Rivers.' })],
      ['removal', `/contacts/${BEN}`, (people) => people.remove(BEN)],
      [
        'permission change',
        PERMISSIONS,
        (people) => people.setPermissions(BEN, { cardAccess: false })
      ]
    ])('allows nothing until a %s has landed', async (_, path, write) => {
      const { server, people, read } = makeService()
      await vi.advanceTimersByTimeAsync(0)
      let release = () => {}
      server.hold.set(path, new Promise((resolve) => (release = resolve)))
      const writing = write(people)
      await vi.advanceTimersByTimeAsync(0)
      server.hold.clear()
      expect(await read()).toEqual({ status: 'unverified' })
      release()
      await writing
      expect((await read()).status).not.toBe('unverified')
    })

    it('is not held up by a change to another contact', async () => {
      const { server, people, read } = makeService()
      await vi.advanceTimersByTimeAsync(0)
      server.hold.set(`/contacts/${CY}`, new Promise(() => {}))
      void people.remove(CY)
      expect((await read()).status).toBe('shared')
    })
  })

  it('never answers for another owner, or for an account signed out meanwhile', async () => {
    const { server, people, account, read } = makeService()
    expect(await people.readProfileForContact(CY, BEN)).toEqual({ status: 'unverified' })

    let release = () => {}
    server.hold.set('/auth/me', new Promise((resolve) => (release = resolve)))
    const reading = read()
    await vi.advanceTimersByTimeAsync(0)
    account.id = null
    people.accountChanged()
    release()
    expect(await reading).toEqual({ status: 'unverified' })
  })
})
