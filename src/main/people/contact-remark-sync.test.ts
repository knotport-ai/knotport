import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AccountIdSchema, type AccountId } from '../../shared/conversations/people'
import {
  getContactNotesFilePath,
  readContactNotes,
  updateContactNotes
} from './contact-notes-store'
import { PeopleService } from './people-service'
import { peopleSyncClient } from './people-sync-client'

const ANA = 'acct_ana'
const CLEO = 'acct_cleo'
const BEN = AccountIdSchema.parse('acct_ben')
const DAN = AccountIdSchema.parse('acct_dan')
const SECRET_NOTE = 'Owes me lunch'

// Strict, as the service refuses a body with a missing or unknown key.
const RemarkBody = z.strictObject({ remark: z.string().nullable(), onlyIfUnset: z.boolean() })
type Write = { owner: string; person: string; body: z.infer<typeof RemarkBody> }

/** The service's contact list and remark route, with its rules for clearing and `onlyIfUnset`. */
class FakeRemarkService {
  syncsRemarks = true
  down = false
  refuseWith: { status: number; errorCode: string } | null = null
  readonly writes: Write[] = []
  readonly bodies: string[] = []
  readonly contacts = new Map<string, AccountId[]>([
    [ANA, [BEN, DAN]],
    [CLEO, [BEN]]
  ])
  private readonly remarks = new Map<
    string,
    { remark: string | null; remarkUpdatedAt: string | null }
  >()
  private clock = 0
  private held: {
    matches: (call: string) => boolean
    reached: () => void
    until: Promise<void>
  }[] = []

  stored(owner: string, person: string) {
    return this.remarks.get(`${owner}>${person}`) ?? { remark: null, remarkUpdatedAt: null }
  }

  store(owner: string, person: string, remark: string | null) {
    this.clock += 1
    const remarkUpdatedAt = new Date(Date.UTC(2026, 11, 21, 0, 0, this.clock)).toISOString()
    this.remarks.set(`${owner}>${person}`, { remark, remarkUpdatedAt })
  }

  /** Answers the next matching call only after `release`, with what was stored when it arrived. */
  hold(matching: string): { reached: Promise<void>; release: () => void } {
    let release = (): void => {}
    const until = new Promise<void>((resolve) => (release = resolve))
    const reached = new Promise<void>((resolve) => {
      this.held.push({ matches: (call) => call.includes(matching), reached: resolve, until })
    })
    return { reached, release }
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const { pathname } = new URL(String(input))
    const call = `${init?.method ?? 'GET'} ${pathname}`
    const owner = String(new Headers(init?.headers).get('authorization')).replace('Bearer ', '')
    if (init?.body) {
      this.bodies.push(String(init.body))
    }
    if (this.down) {
      throw new TypeError('fetch failed')
    }
    const response = this.respond(owner, call, init?.body)
    const held = this.held.findIndex((entry) => entry.matches(call))
    if (held !== -1) {
      const [entry] = this.held.splice(held, 1)
      entry!.reached()
      await entry!.until
    }
    return response
  }

  private respond(owner: string, call: string, body: unknown): Response {
    if (call === 'GET /v1/cloud/auth/me') {
      return Response.json({ accountId: owner, displayName: owner })
    }
    if (call === 'GET /v1/cloud/contacts') {
      const contacts = (this.contacts.get(owner) ?? []).map((accountId) => ({
        accountId,
        displayName: `Public ${accountId}`,
        createdAt: '2026-12-01T00:00:00Z',
        ...(this.syncsRemarks ? this.stored(owner, accountId) : {})
      }))
      return Response.json({ contacts })
    }
    if (call === 'GET /v1/cloud/contacts/requests') {
      return Response.json({ requests: [] })
    }
    if (call === 'GET /v1/cloud/contacts/permissions') {
      return Response.json({ people: [] })
    }
    const person = /^PUT \/v1\/cloud\/contacts\/([^/]+)\/remark$/.exec(call)?.[1]
    if (!person || !this.syncsRemarks) {
      return Response.json({ errorCode: 'not_found' }, { status: 404 })
    }
    const write = RemarkBody.parse(JSON.parse(String(body)))
    this.writes.push({ owner, person, body: write })
    if (this.refuseWith) {
      const { status, errorCode } = this.refuseWith
      return Response.json({ errorCode }, { status })
    }
    if (!(write.onlyIfUnset && this.stored(owner, person).remarkUpdatedAt)) {
      this.store(owner, person, write.remark || null)
    }
    return Response.json({ accountId: person, ...this.stored(owner, person) })
  }
}

describe('contact remark sync', () => {
  let profileDir: string
  let cloud: FakeRemarkService
  let account: string | null
  let services: PeopleService[]

  beforeEach(async () => {
    profileDir = await mkdtemp(join(tmpdir(), 'knotport-remark-sync-'))
    cloud = new FakeRemarkService()
    account = ANA
    services = []
  })

  afterEach(async () => {
    await Promise.all(services.map((service) => service.close()))
    await rm(profileDir, { recursive: true, force: true })
  })

  function desktop(): PeopleService {
    const service = new PeopleService({
      client: peopleSyncClient(cloud.fetch),
      account: () => account,
      withAuth: async (call) =>
        account
          ? {
              status: 'ok',
              value: await call({ baseUrl: 'http://sync.test', accessToken: account })
            }
          : { status: 'off' },
      onChanged: () => {},
      contactNotes: {
        read: (owner) => readContactNotes(owner, profileDir),
        update: (owner, change) => updateContactNotes(owner, change, profileDir)
      }
    })
    services.push(service)
    return service
  }

  async function signIn(): Promise<PeopleService> {
    const service = desktop()
    service.accountChanged()
    await vi.waitFor(() => expect(service.snapshot().status).toBe('ready'))
    return service
  }

  /** The file as a version without remark sync left it. */
  function seedLegacy(accounts: Record<string, Record<string, { remark: string; note: string }>>) {
    const entries = Object.fromEntries(
      Object.entries(accounts).map(([owner, notes]) => [
        owner,
        Object.fromEntries(
          Object.entries(notes).map(([person, note]) => [person, { ...note, updatedAt: 1 }])
        )
      ])
    )
    return writeFile(
      getContactNotesFilePath(profileDir),
      JSON.stringify({ version: 1, accounts: entries })
    )
  }

  const saved = async (person: AccountId, owner = ANA) =>
    (await readContactNotes(owner, profileDir))[person]
  const shown = (service: PeopleService, person: AccountId) => {
    const snapshot = service.snapshot()
    return snapshot.status === 'ready' ? snapshot.contactNotes?.[person]?.remark : undefined
  }
  const expectShown = (service: PeopleService, person: AccountId, remark: string) =>
    vi.waitFor(() => expect(shown(service, person)).toBe(remark))
  const expectSaved = (person: AccountId, entry: object | undefined) =>
    vi.waitFor(async () => {
      const actual = await saved(person)
      return entry ? expect(actual).toMatchObject(entry) : expect(actual).toBeUndefined()
    })

  describe('uploading remarks from before syncing', () => {
    it('uploads each contact once, without the note', async () => {
      await seedLegacy({
        [ANA]: {
          [BEN]: { remark: 'Benny', note: SECRET_NOTE },
          [DAN]: { remark: '', note: 'Note only' },
          acct_removed: { remark: 'No longer a contact', note: '' }
        }
      })
      const service = await signIn()
      await expectSaved(BEN, { remark: 'Benny', note: SECRET_NOTE, remarkSync: 'synced' })
      expect(cloud.writes).toEqual([
        { owner: ANA, person: BEN, body: { remark: 'Benny', onlyIfUnset: true } }
      ])
      expect((await saved(BEN))?.remarkUpdatedAt).toBe(cloud.stored(ANA, BEN).remarkUpdatedAt)

      await service.refresh()
      await service.refresh()
      expect(cloud.writes).toHaveLength(1)
      expect(await saved(DAN)).toMatchObject({ remark: '', note: 'Note only' })
      expect(cloud.bodies.join()).not.toMatch(/Owes me lunch|Note only/)
    })

    it('retries after the next contact list when the service fails', async () => {
      await seedLegacy({ [ANA]: { [BEN]: { remark: 'Benny', note: '' } } })
      cloud.refuseWith = { status: 503, errorCode: 'server_error' }
      const service = await signIn()
      await vi.waitFor(() => expect(cloud.writes).toHaveLength(1))
      expect((await saved(BEN))?.remarkSync).toBeUndefined()
      expect(shown(service, BEN)).toBe('Benny')

      cloud.refuseWith = null
      await service.refresh()
      await expectSaved(BEN, { remark: 'Benny', remarkSync: 'synced' })
      expect(cloud.writes[1]?.body).toEqual({ remark: 'Benny', onlyIfUnset: true })
    })

    it('goes on to the next contact when one is refused', async () => {
      await seedLegacy({
        [ANA]: { [BEN]: { remark: 'Benny', note: '' }, [DAN]: { remark: 'Danny', note: '' } }
      })
      cloud.refuseWith = { status: 404, errorCode: 'contact_not_found' }
      await signIn()
      await vi.waitFor(() => expect(cloud.writes.map((w) => w.person)).toEqual([BEN, DAN]))
    })

    it('stops at a rate limit', async () => {
      await seedLegacy({
        [ANA]: { [BEN]: { remark: 'Benny', note: '' }, [DAN]: { remark: 'Danny', note: '' } }
      })
      cloud.refuseWith = { status: 429, errorCode: 'rate_limited' }
      const service = await signIn()
      await vi.waitFor(() => expect(cloud.writes).toHaveLength(1))
      cloud.refuseWith = null
      await service.refresh()
      await expectSaved(DAN, { remarkSync: 'synced' })
      expect(cloud.writes.map((w) => w.person)).toEqual([BEN, BEN, DAN])
    })

    it.each([
      ['set', 'From the phone', { remark: 'From the phone', note: SECRET_NOTE }],
      ['cleared', null, { remark: '', note: SECRET_NOTE }]
    ])('takes a remark already %s elsewhere', async (_state, remote, entry) => {
      await seedLegacy({ [ANA]: { [BEN]: { remark: 'Benny', note: SECRET_NOTE } } })
      cloud.store(ANA, BEN, remote)
      await signIn()
      await expectSaved(BEN, { ...entry, remarkSync: 'synced' })
      expect(cloud.stored(ANA, BEN).remark).toBe(remote)
    })

    it('leaves everything as it was on a service without remarks', async () => {
      await seedLegacy({ [ANA]: { [BEN]: { remark: 'Benny', note: SECRET_NOTE } } })
      const before = await readFile(getContactNotesFilePath(profileDir), 'utf8')
      cloud.syncsRemarks = false
      const service = await signIn()
      await service.refresh()
      expect(shown(service, BEN)).toBe('Benny')
      expect(cloud.bodies).toEqual([])
      expect(await readFile(getContactNotesFilePath(profileDir), 'utf8')).toBe(before)

      cloud.syncsRemarks = true
      await service.refresh()
      await expectSaved(BEN, { remark: 'Benny', remarkSync: 'synced' })
    })

    it('stops when the account changes, and never mixes two accounts', async () => {
      await seedLegacy({
        [ANA]: { [BEN]: { remark: 'Benny', note: '' }, [DAN]: { remark: 'Danny', note: '' } },
        [CLEO]: { [BEN]: { remark: 'Boss', note: '' } }
      })
      const upload = cloud.hold(`PUT /v1/cloud/contacts/${BEN}/remark`)
      const service = await signIn()
      await upload.reached
      account = CLEO
      service.accountChanged()
      upload.release()
      await service.refresh()
      await vi.waitFor(async () =>
        expect(await saved(BEN, CLEO)).toMatchObject({ remark: 'Boss', remarkSync: 'synced' })
      )
      expect(cloud.writes.map(({ owner, person }) => [owner, person])).toEqual([
        [ANA, BEN],
        [CLEO, BEN]
      ])
      // Ana's are untouched, and finish the next time Ana signs in.
      expect((await saved(BEN))?.remarkSync).toBeUndefined()
      expect((await saved(DAN))?.remarkSync).toBeUndefined()
      account = ANA
      service.accountChanged()
      await expectSaved(DAN, { remark: 'Danny', remarkSync: 'synced' })
    })
  })

  describe('editing', () => {
    it('sends a changed remark, and nothing for a note', async () => {
      const service = await signIn()
      const result = await service.setContactNote(BEN, { remark: ' Big   Ben ', note: SECRET_NOTE })
      expect(result).toMatchObject({ ok: true, value: { remark: 'Big Ben', note: SECRET_NOTE } })
      await expectSaved(BEN, { remark: 'Big Ben', remarkSync: 'synced' })
      expect(cloud.writes).toEqual([
        { owner: ANA, person: BEN, body: { remark: 'Big Ben', onlyIfUnset: false } }
      ])

      await service.setContactNote(BEN, { remark: 'Big Ben', note: 'Another note' })
      await service.setContactNote(DAN, { remark: '', note: 'Note only' })
      await service.refresh()
      expect(await saved(BEN)).toMatchObject({ note: 'Another note', remarkSync: 'synced' })
      expect(cloud.bodies).toHaveLength(1)
      expect(cloud.bodies[0]).not.toContain(SECRET_NOTE)
    })

    it('keeps an offline edit over the stored remark until it is sent', async () => {
      cloud.store(ANA, BEN, 'Old')
      const service = await signIn()
      await expectShown(service, BEN, 'Old')
      cloud.down = true
      expect(await service.setContactNote(BEN, { remark: 'New', note: '' })).toMatchObject({
        ok: true
      })
      await vi.waitFor(() => expect(cloud.bodies).toHaveLength(1))
      expect(await saved(BEN)).toMatchObject({ remark: 'New', remarkSync: 'pending' })

      // It survives a restart, and a contact list that still has the old one.
      await service.close()
      cloud.down = false
      const upload = cloud.hold(`PUT /v1/cloud/contacts/${BEN}/remark`)
      const restarted = await signIn()
      await upload.reached
      expect(shown(restarted, BEN)).toBe('New')
      upload.release()
      await expectSaved(BEN, { remark: 'New', remarkSync: 'synced' })
      expect(cloud.stored(ANA, BEN).remark).toBe('New')
    })

    it('sends a clear made offline', async () => {
      cloud.store(ANA, BEN, 'Old')
      const service = await signIn()
      await expectShown(service, BEN, 'Old')
      cloud.down = true
      expect(await service.setContactNote(BEN, { remark: '', note: '' })).toEqual({
        ok: true,
        value: null
      })
      await vi.waitFor(() => expect(cloud.bodies).toHaveLength(1))
      cloud.down = false
      await service.refresh()
      await expectSaved(BEN, undefined)
      expect(cloud.writes).toEqual([
        { owner: ANA, person: BEN, body: { remark: null, onlyIfUnset: false } }
      ])
      expect(shown(service, BEN)).toBeUndefined()
    })

    it('ends on the last of two quick edits', async () => {
      const service = await signIn()
      const upload = cloud.hold(`PUT /v1/cloud/contacts/${BEN}/remark`)
      await service.setContactNote(BEN, { remark: 'First', note: '' })
      await upload.reached
      await service.setContactNote(BEN, { remark: 'Second', note: '' })
      upload.release()
      await expectSaved(BEN, { remark: 'Second', remarkSync: 'synced' })
      expect(cloud.stored(ANA, BEN).remark).toBe('Second')
    })

    it('is not undone by a contact list read before it was stored', async () => {
      cloud.store(ANA, BEN, 'Old')
      const service = await signIn()
      await expectShown(service, BEN, 'Old')
      const list = cloud.hold('GET /v1/cloud/contacts/requests')
      const refreshing = service.refresh()
      await list.reached
      await service.setContactNote(BEN, { remark: 'New', note: '' })
      await expectSaved(BEN, { remark: 'New', remarkSync: 'synced' })
      list.release()
      await refreshing
      expect(await saved(BEN)).toMatchObject({ remark: 'New', remarkSync: 'synced' })
    })
  })

  it('follows changes from other devices once synced, keeping the note', async () => {
    await seedLegacy({ [ANA]: { [BEN]: { remark: 'Benny', note: SECRET_NOTE } } })
    const service = await signIn()
    await expectSaved(BEN, { remarkSync: 'synced' })

    cloud.store(ANA, BEN, 'Renamed on the phone')
    cloud.store(ANA, DAN, 'New on the phone')
    await service.refreshFor(CLEO)
    expect(shown(service, BEN)).toBe('Benny')
    await service.refreshFor(ANA)
    expect(shown(service, BEN)).toBe('Renamed on the phone')
    expect(shown(service, DAN)).toBe('New on the phone')

    cloud.store(ANA, BEN, null)
    cloud.store(ANA, DAN, null)
    await service.refreshFor(ANA)
    expect(await saved(BEN)).toMatchObject({ remark: '', note: SECRET_NOTE, remarkSync: 'synced' })
    expect(await saved(DAN)).toBeUndefined()
    expect(cloud.writes).toHaveLength(1)
  })

  it('keeps remarks apart from the names other people use', async () => {
    cloud.store(ANA, BEN, 'Benny')
    const service = await signIn()
    await expectShown(service, BEN, 'Benny')
    const snapshot = service.snapshot()
    expect(snapshot.status === 'ready' && snapshot.contacts[0]).toMatchObject({
      person: { name: `Public ${BEN}` }
    })
    expect(JSON.stringify(snapshot.status === 'ready' && snapshot.contacts)).not.toContain('Benny')
  })
})
