// One signed-in account's session with the sync service, and the small results its calls share.
import type {
  AccountId,
  Contact,
  ContactLocalNote,
  ContactPermissions,
  ContactRequest,
  ContactRequestId,
  PeopleError,
  PeopleResult,
  PeopleSnapshot,
  Person,
  Presence,
  SentContactRequest
} from '../../shared/conversations/people'

type Lists = {
  me: Person
  contacts: Contact[]
  requests: ContactRequest[]
  agentAccess: Partial<Record<AccountId, boolean>>
  cardAccess?: Partial<Record<AccountId, boolean>>
}

/** One signed-in account's session with the service; a sign-out or account change starts another. */
export class Run {
  lists: Lists | null = null
  contactNotes: Partial<Record<AccountId, ContactLocalNote>> = {}
  /** Contacts whose remark the service stores, from the last list read. Empty on one that syncs none. */
  remarkPeers: ReadonlySet<AccountId> = new Set()
  /** Orders list reads against remark writes, so a list read before a write cannot undo it. */
  remarkClock = 0
  readonly remarkStoredAt = new Map<AccountId, number>()
  remarkUploads: Promise<void> = Promise.resolve()
  /** Who sent each request this run has seen, kept after it leaves the pending list. */
  readonly requesters = new Map<ContactRequestId, AccountId>()
  presence: { accounts: Partial<Record<AccountId, Presence>>; readAt: number } | null = null
  timer: ReturnType<typeof setTimeout> | null = null
  ticks = 0
  failures = 0
  /** Whether the last call reached the service, whatever it answered. */
  reachable = true
  /** Whether contacts reads were rejected because this device is awaiting review. */
  devicePendingReview = false
  listsRead: Promise<void> | null = null
  listsReadAgain: Promise<void> | null = null
  readonly sends = new Map<AccountId, Promise<PeopleResult<SentContactRequest>>>()
  readonly changes = new Map<string, Promise<PeopleResult<void>>>()
  /** The last write asked for each person, which the next one waits for. */
  readonly permissionWrites = new Map<AccountId, Promise<PeopleResult<ContactPermissions>>>()
  /** This computer's own writes, by what they change: a read that one began during may be old. */
  readonly localWrites = new Map<string, { started: number; settled: number }>()

  constructor(readonly account: string) {}
}

export const OWN_PROFILE_WRITE = 'profile'
export const permissionWriteKey = (person: AccountId): string => `permissions:${person}`
export const removalKey = (person: AccountId): string => `remove:${person}`

export async function trackLocalWrite<T>(
  run: Run,
  key: string,
  write: () => Promise<T>
): Promise<T> {
  const count = run.localWrites.get(key) ?? { started: 0, settled: 0 }
  run.localWrites.set(key, count)
  count.started += 1
  try {
    return await write()
  } finally {
    count.settled += 1
  }
}

export type Attempt<T> =
  | { ok: true; value: T }
  | { ok: false; error: PeopleError; code: string | null }

export const OFF: { ok: false; error: PeopleError } = { ok: false, error: { kind: 'off' } }
export const NOT_FOUND: { ok: false; error: PeopleError } = {
  ok: false,
  error: { kind: 'not-found' }
}
export const DONE: PeopleResult<void> = { ok: true, value: undefined }

export function snapshotOfRun(run: Run | null): PeopleSnapshot {
  if (!run) {
    return { status: 'off' }
  }
  if (!run.lists) {
    return {
      status: 'loading',
      reachable: run.reachable,
      ...(run.devicePendingReview ? { devicePendingReview: true } : {})
    }
  }
  return {
    status: 'ready',
    reachable: run.reachable,
    ...(run.devicePendingReview ? { devicePendingReview: true } : {}),
    ...run.lists,
    presence: run.presence?.accounts ?? null,
    ...(Object.keys(run.contactNotes).length > 0 ? { contactNotes: run.contactNotes } : {})
  }
}

export function resultOf<T>(attempt: Attempt<T>): PeopleResult<T> {
  return attempt.ok ? attempt : { ok: false, error: attempt.error }
}

/** A second identical call while the first is out shares its answer. */
export function shared<K, V>(map: Map<K, Promise<V>>, key: K, start: () => Promise<V>): Promise<V> {
  const pending = map.get(key)
  if (pending) {
    return pending
  }
  const promise = start().finally(() => map.delete(key))
  map.set(key, promise)
  return promise
}

export function enqueueRunListsRead(run: Run, runRead: () => Promise<void>): Promise<void> {
  if (!run.listsRead) {
    run.listsRead = runRead().finally(() => {
      run.listsRead = null
    })
    return run.listsRead
  }
  run.listsReadAgain ??= run.listsRead.then(() => {
    run.listsReadAgain = null
    return enqueueRunListsRead(run, runRead)
  })
  return run.listsReadAgain
}

export function applyRunPresenceRead(
  run: Run,
  read: Attempt<Partial<Record<AccountId, Presence>>>,
  staleMs: number
): void {
  const now = Date.now()
  if (read.ok) {
    run.presence = { accounts: read.value, readAt: now }
  } else if (run.presence && now - run.presence.readAt > staleMs) {
    run.presence = null
  }
}

export function runIdempotentChange(args: {
  run: Run
  key: string
  attempt: () => Promise<Attempt<void>>
  isCurrent: () => boolean
  readAll: () => Promise<void>
  done: { code: string; holds?: (run: Run) => boolean }
}): Promise<PeopleResult<void>> {
  return shared(args.run.changes, args.key, async () => {
    const changed = await trackLocalWrite(args.run, args.key, args.attempt)
    if (!args.isCurrent()) {
      return OFF
    }
    const repeat = !changed.ok && changed.code === args.done.code
    if (!changed.ok && !repeat) {
      return { ok: false, error: changed.error }
    }
    await args.readAll()
    return repeat && args.done.holds && !args.done.holds(args.run) ? NOT_FOUND : DONE
  })
}

export function runPermissionWrite(args: {
  run: Run
  person: AccountId
  attempt: () => Promise<Attempt<ContactPermissions>>
  isCurrent: () => boolean
  refreshLists: () => Promise<void>
}): Promise<PeopleResult<ContactPermissions>> {
  const earlier = args.run.permissionWrites.get(args.person) ?? Promise.resolve()
  const write = trackLocalWrite(args.run, permissionWriteKey(args.person), () =>
    earlier.then(args.attempt)
  )
    .then(async (written) => {
      if (written.ok && args.isCurrent()) {
        if (written.value.cardAccess === false && args.run.lists) {
          args.run.lists.cardAccess = { ...args.run.lists.cardAccess, [args.person]: false }
        }
        await args.refreshLists()
      }
      return args.isCurrent() ? resultOf(written) : OFF
    })
    .finally(() => {
      if (args.run.permissionWrites.get(args.person) === write) {
        args.run.permissionWrites.delete(args.person)
      }
    })
  args.run.permissionWrites.set(args.person, write)
  return write
}

export function runSendContactRequest(args: {
  run: Run
  to: AccountId
  attempt: () => Promise<Attempt<SentContactRequest>>
  isCurrent: () => boolean
  readAll: () => Promise<void>
}): Promise<PeopleResult<SentContactRequest>> {
  return shared(args.run.sends, args.to, async () => {
    const sent = await args.attempt()
    if (!args.isCurrent()) {
      return OFF
    }
    if (!sent.ok && sent.code !== 'already_contact') {
      return { ok: false, error: sent.error }
    }
    await args.readAll()
    return { ok: true, value: sent.ok ? sent.value : { kind: 'contacts' } }
  })
}

export async function runServiceTick(args: {
  run: Run
  tickMs: number
  maxBackoffMs: number
  heartbeat: () => Promise<Attempt<void>>
  readPresence: () => Promise<void>
  readLists: () => Promise<void>
  isCurrent: () => boolean
  schedule: (ms: number) => void
}): Promise<void> {
  const started = Date.now()
  args.run.ticks += 1
  const [beat] = await Promise.all([
    args.heartbeat(),
    args.readPresence(),
    args.run.ticks % 2 === 0 ? args.readLists() : undefined
  ])
  if (!args.isCurrent()) {
    return
  }
  args.run.failures = beat.ok ? 0 : args.run.failures + 1
  const wait = Math.min(args.tickMs * 2 ** args.run.failures, args.maxBackoffMs)
  args.schedule(Math.max(0, wait - (Date.now() - started)))
}
