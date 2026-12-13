import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  AccountIdSchema,
  type AccountId,
  type PeopleSnapshot
} from '../../shared/conversations/people'
import { peopleSyncClient } from './people-sync-client'
import { PRESENCE_STALE_MS, PeopleService, TICK_MS } from './people-service'

// A scripted sync service: the people routes with the service's rules (one pending request per pair, a
// crossing request accepts, decided requests and missing contacts refuse, presence times out at 35 s).
type Account = { id: string; knotportId: string; name: string }

class FakeSyncService {
  readonly log: string[] = []
  readonly refused: string[] = []
  readonly pendingReviewAccounts = new Set<string>()
  readonly confirmedDevices: string[] = []
  down = false
  private readonly accounts = new Map<string, Account>()
  private readonly contacts = new Set<string>()
  /** Use my agent, by `owner>peer`, for those the owner restricted or saved. */
  private readonly agentAccess = new Map<string, boolean>()
  private readonly requests = new Map<
    string,
    { from: string; to: string; status: string; message: string | null; createdAt: string }
  >()
  private readonly devices = new Map<
    string,
    { online: boolean; heartbeatAt: number; offlineAt: number }
  >()
  private held: { path: string; release: Promise<void>; reached: () => void } | null = null

  add(account: Account): void {
    this.accounts.set(account.id, account)
  }

  /** Holds the next call to `path` until `release` settles; resolves once it arrived. */
  hold(path: string, release: Promise<void>): Promise<void> {
    return new Promise((reached) => {
      this.held = { path, release, reached }
    })
  }

  pendingRequests(): number {
    return [...this.requests.values()].filter((request) => request.status === 'pending').length
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (this.down) {
      this.refused.push(url.pathname)
      throw new TypeError('fetch failed')
    }
    const method = init?.method ?? 'GET'
    const caller = String(new Headers(init?.headers).get('authorization')).replace('Bearer ', '')
    this.log.push(`${caller} ${method} ${url.pathname}`)
    if (this.held?.path === url.pathname) {
      const held = this.held
      this.held = null
      held.reached()
      await held.release
    }
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : null
    return this.route(caller, method, url.pathname.split('/').slice(3), body)
  }

  private route(me: string, method: string, path: string[], body: unknown): Response {
    const [area, a, b, c] = path
    const json = (status: number, value: unknown): Response =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' }
      })
    const refuse = (status: number, errorCode: string): Response =>
      json(status, { errorCode, message: errorCode })
    const now = new Date().toISOString()
    if (area === 'auth' && a === 'me') {
      return json(200, this.summary(me, now))
    }
    if (area === 'account' && a === 'security' && b === 'devices' && method === 'POST') {
      const deviceId = c
      if (deviceId) {
        this.confirmedDevices.push(deviceId)
      }
      return json(200, {
        deviceId,
        authorizationState: 'confirmed',
        confirmedAt: now
      })
    }
    if (this.pendingReviewAccounts.has(me) && (area === 'contacts' || area === 'presence')) {
      const message =
        'This device is pending review. Confirm it from an already authorized device to continue.'
      return json(403, {
        errorCode: 'DEVICE_PENDING_REVIEW',
        message,
        error: { code: 'DEVICE_PENDING_REVIEW', message }
      })
    }
    if (area === 'accounts' && b === 'profile') {
      const found = [...this.accounts.values()].find((x) => x.knotportId === a || x.id === a)
      return found ? json(200, this.summary(found.id, now)) : refuse(404, 'account_missing')
    }
    if (area === 'presence') {
      if (a === 'contacts') {
        const ids = [
          me,
          ...[...this.contacts].flatMap((row) =>
            row.startsWith(`${me}>`) ? [row.split('>')[1]] : []
          )
        ]
        return json(200, { accounts: ids.map((id) => this.presence(id)) })
      }
      const device = this.devices.get(me) ?? { online: false, heartbeatAt: 0, offlineAt: 0 }
      this.devices.set(
        me,
        a === 'offline'
          ? { ...device, online: false, offlineAt: Date.now() }
          : { ...device, online: true, heartbeatAt: Date.now() }
      )
      return json(200, this.presence(me))
    }
    if (area !== 'contacts') {
      return refuse(404, 'not_found')
    }
    if (a === 'permissions' && method === 'GET') {
      const rows = [...this.agentAccess].filter(([key]) => key.startsWith(`${me}>`))
      return json(200, {
        people: rows.map(([key, agentAccess]) => this.permissions(key.split('>')[1], agentAccess))
      })
    }
    if (b === 'permissions') {
      const key = `${me}>${a}`
      if (!this.contacts.has(key) && !this.agentAccess.has(key)) {
        return refuse(404, 'contact_not_found')
      }
      if (method === 'PUT') {
        this.agentAccess.set(key, z.object({ agentAccess: z.boolean() }).parse(body).agentAccess)
      }
      return json(200, this.permissions(a, this.agentAccess.get(key) ?? true))
    }
    if (method === 'GET' && a === undefined) {
      const rows = [...this.contacts].filter((row) => row.startsWith(`${me}>`))
      return json(200, {
        contacts: rows.map((row) => ({ ...this.summary(row.split('>')[1], now), createdAt: now }))
      })
    }
    if (a === 'requests' && b === undefined && method === 'GET') {
      const rows = [...this.requests].filter(
        ([, r]) => r.status === 'pending' && (r.from === me || r.to === me)
      )
      return json(200, { requests: rows.map(([id]) => this.request(id, me)) })
    }
    if (a === 'requests' && b === undefined && method === 'POST') {
      const { peerAccountId: peer, message } = z
        .object({ peerAccountId: z.string(), message: z.string().nullable() })
        .parse(body)
      if (this.contacts.has(`${me}>${peer}`)) {
        return refuse(409, 'already_contact')
      }
      const crossing = [...this.requests].find(
        ([, r]) => r.from === peer && r.to === me && r.status === 'pending'
      )
      if (crossing) {
        return json(200, { request: this.acceptRequest(crossing[0], me) })
      }
      const mine = [...this.requests].find(
        ([, r]) => r.from === me && r.to === peer && r.status === 'pending'
      )
      if (mine) {
        return json(200, { request: this.request(mine[0], me) })
      }
      const id = `req_${this.requests.size + 1}`
      this.requests.set(id, { from: me, to: peer, status: 'pending', message, createdAt: now })
      return json(201, { request: this.request(id, me) })
    }
    if (a === 'requests' && (c === 'accept' || c === 'reject')) {
      const request = this.requests.get(b)
      if (!request || request.to !== me) {
        return refuse(404, 'not_found')
      }
      if (request.status !== 'pending') {
        return refuse(409, 'request_decided')
      }
      if (c === 'reject') {
        request.status = 'rejected'
        return new Response(null, { status: 204 })
      }
      return json(200, { request: this.acceptRequest(b, me) })
    }
    if (method === 'DELETE') {
      if (!this.contacts.delete(`${me}>${a}`)) {
        return refuse(404, 'contact_not_found')
      }
      this.contacts.delete(`${a}>${me}`)
      return new Response(null, { status: 204 })
    }
    return refuse(404, 'not_found')
  }

  private acceptRequest(id: string, me: string): object {
    const request = this.requests.get(id)!
    request.status = 'accepted'
    this.contacts.add(`${request.from}>${request.to}`).add(`${request.to}>${request.from}`)
    return this.request(id, me)
  }

  private summary(id: string, now: string): object {
    const account = this.accounts.get(id)!
    return {
      accountId: id,
      knotportId: account.knotportId,
      displayName: account.name,
      avatarUrl: `knotport-avatar://dicebear-rust-10.6.0-styles-10.5.0/lorelei/${account.knotportId}_seed?version=1`,
      nodeId: null,
      createdAt: now
    }
  }

  private request(id: string, me: string): object {
    const r = this.requests.get(id)!
    const other = r.from === me ? r.to : r.from
    return {
      requestId: id,
      fromAccountId: r.from,
      toAccountId: r.to,
      status: r.status,
      direction: r.from === me ? 'outgoing' : 'incoming',
      message: r.message,
      createdAt: r.createdAt,
      decidedAt: null,
      counterpart: { ...this.summary(other, ''), createdAt: '' }
    }
  }

  private permissions(id: string, agentAccess: boolean): object {
    return { accountId: id, agentAccess, cardAccess: true, updatedAt: null }
  }

  private presence(id: string): object {
    const device = this.devices.get(id)
    const online = !!device?.online && Date.now() - device.heartbeatAt <= 35_000
    const seen = device ? Math.max(device.heartbeatAt, device.offlineAt) : 0
    return {
      accountId: id,
      status: online ? 'online' : 'offline',
      updatedAt: new Date().toISOString(),
      lastSeenAt: online || !seen ? null : new Date(seen).toISOString(),
      desktopOnline: online,
      desktopLastSeenAt: null
    }
  }
}

function signedIn(sync: FakeSyncService, account: string) {
  const changes: PeopleSnapshot[] = []
  const state = { signedIn: true, changes }
  const service = new PeopleService({
    client: peopleSyncClient(sync.fetch),
    account: () => (state.signedIn ? account : null),
    withAuth: async (call) =>
      state.signedIn
        ? { status: 'ok', value: await call({ baseUrl: 'http://sync.test', accessToken: account }) }
        : { status: 'off' },
    onChanged: (snapshot) => state.changes.push(snapshot)
  })
  return { service, state }
}

const id = (value: string): AccountId => AccountIdSchema.parse(value)
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

function ready(snapshot: PeopleSnapshot) {
  if (snapshot.status !== 'ready') {
    throw new Error(`expected a ready snapshot, got ${snapshot.status}`)
  }
  return snapshot
}

describe('PeopleService against the sync service', () => {
  let sync: FakeSyncService

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-07T09:00:00Z'))
    sync = new FakeSyncService()
    sync.add({ id: 'acct_ana', knotportId: 'ana', name: 'Ana' })
    sync.add({ id: 'acct_ben', knotportId: 'ben', name: 'Ben' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('requests nothing while signed out or with no sync service', async () => {
    const { service, state } = signedIn(sync, 'acct_ana')
    state.signedIn = false
    service.accountChanged()
    await vi.advanceTimersByTimeAsync(TICK_MS * 6)

    expect(service.snapshot()).toEqual({ status: 'off' })
    expect(await service.sendRequest(id('acct_ben'), null)).toEqual({
      ok: false,
      error: { kind: 'off' }
    })
    expect(await service.lookUp('ben')).toEqual({ ok: false, error: { kind: 'off' } })
    expect(sync.log).toEqual([])
    expect(state.changes).toEqual([])
  })

  it('adds a person: look up, request with a note, accept, and both see each other online', async () => {
    const ana = signedIn(sync, 'acct_ana')
    ana.service.accountChanged()
    expect(ana.service.snapshot()).toEqual({ status: 'loading', reachable: true })
    await settle()
    expect(ready(ana.service.snapshot()).me.name).toBe('Ana')

    const found = await ana.service.lookUp('ben')
    expect(found).toMatchObject({ ok: true, value: { id: 'acct_ben', name: 'Ben' } })
    const sent = await ana.service.sendRequest(id('acct_ben'), 'From the reading group')
    expect(sent).toMatchObject({ ok: true, value: { kind: 'requested' } })
    expect(ready(ana.service.snapshot()).requests).toMatchObject([
      { direction: 'outgoing', person: { id: 'acct_ben' }, note: 'From the reading group' }
    ])

    const ben = signedIn(sync, 'acct_ben')
    ben.service.accountChanged()
    await settle()
    const [incoming] = ready(ben.service.snapshot()).requests
    expect(incoming).toMatchObject({ direction: 'incoming', person: { id: 'acct_ana' } })

    expect(await ben.service.accept(incoming.id)).toEqual({ ok: true, value: undefined })
    const benView = ready(ben.service.snapshot())
    expect(benView.requests).toEqual([])
    expect(benView.contacts.map((contact) => contact.person.id)).toEqual(['acct_ana'])

    await vi.advanceTimersByTimeAsync(TICK_MS * 2)
    const anaView = ready(ana.service.snapshot())
    expect(anaView.requests).toEqual([])
    expect(anaView.contacts.map((contact) => contact.person)).toEqual([
      {
        kind: 'person',
        id: 'acct_ben',
        knotportId: 'ben',
        name: 'Ben',
        avatar: { source: 'generated', seed: 'ben_seed' }
      }
    ])
    expect(anaView.presence?.[id('acct_ben')]).toEqual({ status: 'online' })
    expect(ana.state.changes.at(-1)).toEqual(anaView)
  })

  it('converges when a send, accept or removal is repeated', async () => {
    const ana = signedIn(sync, 'acct_ana')
    const ben = signedIn(sync, 'acct_ben')
    ana.service.accountChanged()
    ben.service.accountChanged()
    await settle()

    const [first, twin] = await Promise.all([
      ana.service.sendRequest(id('acct_ben'), 'Hi'),
      ana.service.sendRequest(id('acct_ben'), 'Hi')
    ])
    const again = await ana.service.sendRequest(id('acct_ben'), 'Hi')
    expect(sync.pendingRequests()).toBe(1)
    const requestId = first.ok && first.value.kind === 'requested' ? first.value.request.id : null
    expect(twin).toEqual(first)
    expect(again).toMatchObject({
      ok: true,
      value: { kind: 'requested', request: { id: requestId } }
    })
    expect(
      sync.log.filter((call) => call === 'acct_ana POST /v1/cloud/contacts/requests')
    ).toHaveLength(2)

    await ben.service.refresh()
    const [incoming] = ready(ben.service.snapshot()).requests
    expect(await ben.service.accept(incoming.id)).toEqual({ ok: true, value: undefined })
    expect(await ben.service.accept(incoming.id)).toEqual({ ok: true, value: undefined })
    expect(await ana.service.sendRequest(id('acct_ben'), 'Hi')).toEqual({
      ok: true,
      value: { kind: 'contacts' }
    })

    expect(await ana.service.remove(id('acct_ben'))).toEqual({ ok: true, value: undefined })
    expect(await ana.service.remove(id('acct_ben'))).toEqual({ ok: true, value: undefined })
    expect(ready(ana.service.snapshot()).contacts).toEqual([])
  })

  it('shows presence as unknown once it goes stale, and again once the service answers', async () => {
    const ana = signedIn(sync, 'acct_ana')
    const ben = signedIn(sync, 'acct_ben')
    ana.service.accountChanged()
    ben.service.accountChanged()
    await settle()
    await ana.service.sendRequest(id('acct_ben'), null)
    await ben.service.refresh()
    await ben.service.accept(ready(ben.service.snapshot()).requests[0].id)
    await ana.service.refresh()
    expect(ready(ana.service.snapshot()).presence?.[id('acct_ben')]).toEqual({ status: 'online' })

    await ben.service.close()
    await vi.advanceTimersByTimeAsync(TICK_MS)
    expect(ready(ana.service.snapshot()).presence?.[id('acct_ben')]).toEqual({
      status: 'offline',
      lastSeenAt: '2026-12-07T09:00:00.000Z'
    })

    sync.down = true
    await vi.advanceTimersByTimeAsync(PRESENCE_STALE_MS - TICK_MS)
    expect(ready(ana.service.snapshot()).presence).not.toBeNull()
    await vi.advanceTimersByTimeAsync(120_000)
    const stale = ready(ana.service.snapshot())
    expect(stale.presence).toBeNull()
    expect(stale.reachable).toBe(false)
    expect(stale.contacts.map((contact) => contact.person.id)).toEqual(['acct_ben'])
    // Backing off: 4 heartbeats in the 155 s down, where a fixed 10 s cadence would make 15.
    expect(sync.refused.filter((path) => path.endsWith('/heartbeat'))).toHaveLength(4)

    sync.down = false
    await vi.advanceTimersByTimeAsync(120_000)
    expect(ready(ana.service.snapshot())).toMatchObject({
      reachable: true,
      presence: { acct_ana: { status: 'online' }, acct_ben: { status: 'offline' } }
    })
  })

  it('says the service cannot be reached before the first read, and recovers', async () => {
    sync.down = true
    const ana = signedIn(sync, 'acct_ana')
    ana.service.accountChanged()
    await settle()
    expect(ana.service.snapshot()).toEqual({ status: 'loading', reachable: false })

    sync.down = false
    await vi.advanceTimersByTimeAsync(TICK_MS * 4)
    expect(ready(ana.service.snapshot()).reachable).toBe(true)
  })

  it("reads every contact's Use my agent in one list, and shows a write once it lands", async () => {
    const ana = signedIn(sync, 'acct_ana')
    const ben = signedIn(sync, 'acct_ben')
    ana.service.accountChanged()
    ben.service.accountChanged()
    await settle()
    await ana.service.sendRequest(id('acct_ben'), null)
    await ben.service.refresh()
    await ben.service.accept(ready(ben.service.snapshot()).requests[0].id)
    await ana.service.refresh()
    expect(ready(ana.service.snapshot()).agentAccess).toEqual({})

    // Two switches in a row: the last one wins, and the snapshot has it before the next poll.
    const [, last] = await Promise.all([
      ana.service.setPermissions(id('acct_ben'), true),
      ana.service.setPermissions(id('acct_ben'), false)
    ])
    expect(last).toEqual({
      ok: true,
      value: { person: 'acct_ben', agentAccess: false, cardAccess: true }
    })
    expect(ready(ana.service.snapshot()).agentAccess).toEqual({ acct_ben: false })

    const again = signedIn(sync, 'acct_ana')
    again.service.accountChanged()
    await settle()
    expect(ready(again.service.snapshot()).agentAccess).toEqual({ acct_ben: false })
    // One list per read, never one request per contact.
    expect(
      sync.log.filter((call) => /GET \/v1\/cloud\/contacts\/[^/]+\/permissions$/.test(call))
    ).toEqual([])
  })

  it('drops what a sign-out overtakes and stops asking, after going offline', async () => {
    const ana = signedIn(sync, 'acct_ana')
    ana.service.accountChanged()
    await settle()

    let release = (): void => {}
    const reached = sync.hold('/v1/cloud/contacts/requests', new Promise((r) => (release = r)))
    const sending = ana.service.sendRequest(id('acct_ben'), null)
    await reached
    await ana.service.leave()
    ana.state.signedIn = false
    release()

    expect(await sending).toEqual({ ok: false, error: { kind: 'off' } })
    expect(ana.service.snapshot()).toEqual({ status: 'off' })
    expect(ana.state.changes.at(-1)).toEqual({ status: 'off' })
    expect(sync.log.at(-1)).toBe('acct_ana POST /v1/cloud/presence/offline')

    const calls = sync.log.length
    await vi.advanceTimersByTimeAsync(TICK_MS * 8)
    expect(sync.log).toHaveLength(calls)
  })

  it('surfaces devicePendingReview on 403 DEVICE_PENDING_REVIEW and clears it once contacts load', async () => {
    sync.pendingReviewAccounts.add('acct_ana')
    const ana = signedIn(sync, 'acct_ana')
    ana.service.accountChanged()
    await settle()

    expect(ana.service.snapshot()).toEqual({
      status: 'loading',
      reachable: true,
      devicePendingReview: true
    })

    // Confirming the device from a trusted device calls the confirm route.
    const confirmed = await ana.service.confirmAccountDevice('dev_pending_1')
    expect(confirmed).toEqual({ ok: true, value: { available: true, confirmed: true } })
    expect(sync.confirmedDevices).toEqual(['dev_pending_1'])

    // Once approved, refreshing clears devicePendingReview and loads contacts cleanly.
    sync.pendingReviewAccounts.delete('acct_ana')
    await ana.service.refresh()
    const snap = ready(ana.service.snapshot())
    expect(snap.devicePendingReview).toBeUndefined()
    expect(snap.me.id).toBe('acct_ana')
  })
})
