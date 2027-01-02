// This host on the sync service: online while signed in, contacts, requests and presence kept fresh, and
// the changes the renderer asks for. A repeated change converges, as the service answers a repeat whose
// work is done with a refusal this treats as done.
import type {
  AccountId,
  ContactPermissions,
  ContactPermissionsPatch,
  ContactRequestId,
  DeviceConfirmationProof,
  PeopleAccountProfile,
  PeopleAccountProfilePatch,
  PeopleProfileUpdateResult,
  PeopleResult,
  PeopleSnapshot,
  SentContactRequest
} from '../../shared/conversations/people'
import type { KpUiImageQuery } from '../../shared/kp-ui/kp-ui-image-search'
import { settleWithinMs } from '../startup/quit/quit-teardown-deadline'
import {
  applyRunContactNoteWrite,
  applyRunRemarksRead,
  loadRunContactNotes,
  type ContactNotesContext,
  type ContactNotesPort
} from './contact-remark-sync'
import {
  applyRunSelfProfile,
  readAndApplyRunLists,
  runAccountProfileUpdate,
  runPeopleAttempt,
  type PeopleServicePorts,
  type WithSyncAuth
} from './people-account-ops'
import { readContactProfile } from './contact-profile-read'
import type { SyncAuth } from './people-sync-client'
import {
  applyRunPresenceRead,
  enqueueRunListsRead,
  OFF,
  removalKey,
  resultOf,
  Run,
  runIdempotentChange,
  runPermissionWrite,
  runSendContactRequest,
  runServiceTick,
  snapshotOfRun,
  type Attempt
} from './people-run'
import { scopePeopleAuth } from './desktop-social-session-fence'

export const TICK_MS = 10_000
const MAX_BACKOFF_MS = 120_000
export const PRESENCE_STALE_MS = 45_000
const OFFLINE_WAIT_MS = 2_000

export type { ContactNotesPort, WithSyncAuth }

export class PeopleService {
  private run: Run | null = null
  private sessionIdentity = {}
  private closed = false
  private emitted = JSON.stringify(snapshotOfRun(null))

  constructor(private readonly ports: PeopleServicePorts) {}

  currentAccount = (): string | null => (this.closed ? null : (this.run?.account ?? null))
  currentAccountSession = (): Pick<Run, 'account'> | null => (this.closed ? null : this.run)
  currentDesktopSocialSession = (): object => this.sessionIdentity
  snapshot = (): PeopleSnapshot => snapshotOfRun(this.run)

  accountChanged(): void {
    const account = this.closed ? null : this.ports.account()
    if (account === (this.run?.account ?? null)) {
      return
    }
    this.end()
    if (account) {
      this.begin(account)
    }
    this.emit()
    this.ports.onAccountStateChanged?.(account ? 'active' : 'off')
  }

  async leave(withAuth = this.ports.withAuth): Promise<void> {
    if (!this.run) {
      return
    }
    this.end()
    this.emit()
    this.ports.onAccountStateChanged?.(this.closed ? 'closed' : 'off')
    await settleWithinMs(
      withAuth((auth) => this.ports.client.goOffline(auth)),
      OFFLINE_WAIT_MS
    )
  }

  close(): Promise<void> {
    const endingSession = this.closed ? undefined : this.ports.withdrawAuth?.()
    this.closed = true
    this.ports.onAccountStateChanged?.('closed')
    return this.leave(endingSession)
  }

  refresh = (): Promise<void> => (this.run ? this.readAll(this.run) : Promise.resolve())

  /** For news about one account's lists, which a sign-out or account change makes moot. */
  refreshFor = (account: string): Promise<void> =>
    this.currentAccount() === account ? this.refresh() : Promise.resolve()

  lookUp = (knotportId: string) => this.read((auth) => this.ports.client.lookUp(auth, knotportId))
  contactProfile = (person: AccountId) =>
    this.read((auth) => this.ports.client.contactProfile(auth, person))
  accountSecurity = () => this.read((auth) => this.ports.client.accountSecurity(auth))
  revokeAccountSession = (sessionId: string) =>
    this.read((auth) => this.ports.client.revokeAccountSession(auth, sessionId))
  confirmAccountDevice = (deviceId: string) =>
    this.read((auth) => this.ports.client.confirmAccountDevice(auth, deviceId))
  requestDeviceConfirmationCode = () =>
    this.read((auth) => this.ports.client.requestDeviceConfirmationCode(auth))
  confirmDeviceWithProof = (proof: DeviceConfirmationProof) =>
    this.read((auth) => this.ports.client.confirmDeviceWithProof(auth, proof))
  /** A photo for a chat's SearchImage; off while signed out, like every account read. */
  searchImage = (query: KpUiImageQuery) =>
    this.read((auth) => this.ports.client.visuals.searchImage(auth, query))

  private withRun<T>(fn: (run: Run) => Promise<PeopleResult<T>>): Promise<PeopleResult<T>> {
    return this.run ? fn(this.run) : Promise.resolve(OFF)
  }

  setContactNote = (person: AccountId, input: { remark: string; note: string }) =>
    this.withRun((run) => applyRunContactNoteWrite(this.notesOf(run), person, input))

  async accountProfile(): Promise<PeopleResult<PeopleAccountProfile>> {
    const run = this.run
    const read = await this.read((auth) => this.ports.client.accountProfile(auth))
    if (run && read.ok) {
      this.applySelfProfile(run, read.value)
    }
    return read
  }

  updateAccountProfile(patch: PeopleAccountProfilePatch): Promise<PeopleProfileUpdateResult> {
    const run = this.run
    return run
      ? runAccountProfileUpdate({
          run,
          client: this.ports.client,
          withAuth: scopePeopleAuth(this.ports.withAuth, () => this.run === run),
          patch,
          isCurrent: () => this.run === run,
          onReached: (reachable) => this.reached(run, reachable),
          onOff: () => this.dropRun(run),
          onApplied: (profile) => this.applySelfProfile(run, profile)
        })
      : Promise.resolve(OFF)
  }

  private applySelfProfile(run: Run, profile: PeopleAccountProfile): void {
    if (applyRunSelfProfile(run, profile)) {
      this.emit()
    }
    this.ports.onSelfProfileUpdated?.(profile)
  }

  /** What `recipient` may read about `owner`, asked of the service every time. */
  readProfileForContact = (owner: AccountId, recipient: AccountId) =>
    readContactProfile(this.ports.client, this.run, this.attempt, owner, recipient)

  sendRequest(to: AccountId, note: string | null): Promise<PeopleResult<SentContactRequest>> {
    return this.withRun((run) =>
      runSendContactRequest({
        run,
        to,
        attempt: () => this.attempt(run, (auth) => this.ports.client.sendRequest(auth, to, note)),
        isCurrent: () => this.run === run,
        readAll: () => this.readAll(run)
      })
    )
  }

  accept(request: ContactRequestId): Promise<PeopleResult<void>> {
    return this.change(`accept:${request}`, (auth) => this.ports.client.accept(auth, request), {
      code: 'request_decided',
      holds: (run) =>
        run.lists?.contacts.some((contact) => contact.person.id === run.requesters.get(request)) ??
        false
    })
  }

  decline = (request: ContactRequestId): Promise<PeopleResult<void>> =>
    this.change(`decline:${request}`, (auth) => this.ports.client.decline(auth, request), {
      code: 'request_decided'
    })

  remove = (person: AccountId): Promise<PeopleResult<void>> =>
    this.change(removalKey(person), (auth) => this.ports.client.remove(auth, person), {
      code: 'contact_not_found'
    })

  permissions = (person: AccountId): Promise<PeopleResult<ContactPermissions>> =>
    this.read((auth) => this.ports.client.permissions(auth, person))

  setPermissions(
    person: AccountId,
    patch: boolean | ContactPermissionsPatch
  ): Promise<PeopleResult<ContactPermissions>> {
    return this.withRun((run) =>
      runPermissionWrite({
        run,
        person,
        attempt: () =>
          this.attempt(run, (auth) => this.ports.client.setPermissions(auth, person, patch)),
        isCurrent: () => this.run === run,
        refreshLists: () => this.readListsAfterNow(run)
      })
    )
  }

  private notesOf = (run: Run): ContactNotesContext => ({
    run,
    port: this.ports.contactNotes,
    client: this.ports.client,
    attempt: (call) => this.attempt(run, call),
    isCurrent: () => this.run === run,
    onChanged: () => this.emit()
  })

  private async read<T>(call: (auth: SyncAuth) => Promise<T>): Promise<PeopleResult<T>> {
    const run = this.run
    const read = run ? await this.attempt(run, call) : null
    return read && this.run === run ? resultOf(read) : OFF
  }

  private change(
    key: string,
    call: (auth: SyncAuth) => Promise<void>,
    done: { code: string; holds?: (run: Run) => boolean }
  ): Promise<PeopleResult<void>> {
    return this.withRun((run) =>
      runIdempotentChange({
        run,
        key,
        attempt: () => this.attempt(run, call),
        isCurrent: () => this.run === run,
        readAll: () => this.readAll(run),
        done
      })
    )
  }

  private begin(account: string): void {
    const run = new Run(account)
    this.run = run
    loadRunContactNotes(this.notesOf(run))
    void this.attempt(run, (auth) => this.ports.client.goOnline(auth))
    void this.readAll(run)
    this.schedule(run, TICK_MS)
  }

  private schedule(run: Run, ms: number): void {
    run.timer = setTimeout(
      () =>
        void runServiceTick({
          run,
          tickMs: TICK_MS,
          maxBackoffMs: MAX_BACKOFF_MS,
          heartbeat: () => this.attempt(run, (auth) => this.ports.client.heartbeat(auth)),
          readPresence: () => this.readPresence(run),
          readLists: () => this.readListsAfterNow(run),
          isCurrent: () => this.run === run,
          schedule: (wait) => this.schedule(run, wait)
        }),
      ms
    )
    run.timer.unref?.()
  }

  private end(): void {
    this.sessionIdentity = {}
    clearTimeout(this.run?.timer ?? undefined)
    this.run = null
  }

  private readAll = async (run: Run): Promise<void> => {
    await Promise.all([this.readListsAfterNow(run), this.readPresence(run)])
  }

  private readListsAfterNow = (run: Run): Promise<void> =>
    enqueueRunListsRead(run, () =>
      readAndApplyRunLists({
        run,
        client: this.ports.client,
        attempt: (call) => this.attempt(run, call),
        isCurrent: () => this.run === run,
        onSelfProfileUpdated: this.ports.onSelfProfileUpdated,
        onRemarksRead: (rows, readAt) => applyRunRemarksRead(this.notesOf(run), rows, readAt),
        onChanged: () => this.emit()
      })
    )

  private async readPresence(run: Run): Promise<void> {
    const read = await this.attempt(run, (auth) => this.ports.client.presence(auth))
    if (this.run === run) {
      applyRunPresenceRead(run, read, PRESENCE_STALE_MS)
      this.emit()
    }
  }

  private dropRun(run: Run): void {
    if (this.run === run) {
      this.end()
      this.emit()
      this.ports.onAccountStateChanged?.('off')
    }
  }

  private attempt = <T>(run: Run, call: (auth: SyncAuth) => Promise<T>): Promise<Attempt<T>> =>
    runPeopleAttempt({
      withAuth: scopePeopleAuth(this.ports.withAuth, () => this.run === run),
      call,
      onReached: (reachable) => this.reached(run, reachable),
      onOff: () => this.dropRun(run)
    })

  private reached(run: Run, reachable: boolean): void {
    if (this.run === run && run.reachable !== reachable) {
      run.reachable = reachable
      this.emit()
    }
  }

  private emit(): void {
    const snapshot = this.snapshot()
    const key = JSON.stringify(snapshot)
    if (key !== this.emitted) {
      this.emitted = key
      this.ports.onChanged(snapshot)
    }
  }
}
