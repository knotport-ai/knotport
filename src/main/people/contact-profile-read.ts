// Asks the service what one contact may read about the owner, now. Another device can take the card back
// or edit it without this one hearing of it, so nothing read earlier counts as an answer.
import type {
  AccountId,
  ContactPermissions,
  PeopleAccountProfile
} from '../../shared/conversations/people'
import { isDevicePendingReviewCode, type ContactRow } from '../../shared/conversations/people-wire'
import { settleWithinMs } from '../startup/quit/quit-teardown-deadline'
import { contactVisibleProfileOf, type ContactProfileRead } from './contact-visible-profile'
import {
  OWN_PROFILE_WRITE,
  permissionWriteKey,
  removalKey,
  type Attempt,
  type Run
} from './people-run'
import type { PeopleSyncClient, SyncAuth } from './people-sync-client'

/** A bot's turn waits on this, so it gives up sooner than an ordinary request. */
export const CONTACT_PROFILE_READ_MS = 5_000

const WITHHELD: ContactProfileRead = { status: 'withheld' }
const UNVERIFIED: ContactProfileRead = { status: 'unverified' }

/** How often a read that one of this computer's own writes overtook starts over. */
const READS = 3

export async function readContactProfile(
  client: PeopleSyncClient,
  run: Run | null,
  attempt: <T>(run: Run, call: (auth: SyncAuth) => Promise<T>) => Promise<Attempt<T>>,
  owner: AccountId,
  recipient: AccountId
): Promise<ContactProfileRead> {
  if (run?.account !== owner) {
    return UNVERIFIED
  }
  const writes = () =>
    [OWN_PROFILE_WRITE, permissionWriteKey(recipient), removalKey(recipient)].map(
      (key) => run.localWrites.get(key) ?? { started: 0, settled: 0 }
    )
  const begun = () => writes().reduce((sum, { started }) => sum + started, 0)
  for (let reads = 0; reads < READS; reads += 1) {
    // A write on its way may or may not be on the service yet, so the service cannot answer for it.
    if (writes().some(({ started, settled }) => started > settled)) {
      return UNVERIFIED
    }
    const before = begun()
    const settled = await settleWithinMs(
      attempt(run, (auth) =>
        Promise.all([
          client.accountProfile(auth),
          // Permissions are answered for former contacts too, so being one is its own question.
          client.contacts(auth),
          client.permissions(auth, recipient)
        ])
      ),
      CONTACT_PROFILE_READ_MS
    )
    // The three answers come at different times: one from before a write is not what is shared now.
    if (begun() === before) {
      return settled.outcome === 'settled' ? answerOf(run, recipient, settled.value) : UNVERIFIED
    }
  }
  return UNVERIFIED
}

function answerOf(
  run: Run,
  recipient: AccountId,
  read: Attempt<[PeopleAccountProfile, ContactRow[], ContactPermissions]>
): ContactProfileRead {
  if (!read.ok) {
    return read.code === 'contact_not_found' || isDevicePendingReviewCode(read.code)
      ? WITHHELD
      : UNVERIFIED
  }
  const [account, contacts, permissions] = read.value
  if (
    account.accountId !== run.account ||
    permissions.person !== recipient ||
    permissions.cardAccess !== true ||
    !contacts.some(({ person }) => person.id === recipient)
  ) {
    return WITHHELD
  }
  const profile = contactVisibleProfileOf(account)
  return profile ? { status: 'shared', profile } : WITHHELD
}
