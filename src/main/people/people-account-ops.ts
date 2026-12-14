import type {
  AccountId,
  ContactLocalNote,
  PeopleAccountProfile,
  PeopleAccountProfilePatch,
  PeopleProfileUpdateResult,
  PeopleResult,
  PeopleSnapshot,
  Person
} from '../../shared/conversations/people'
import {
  isDevicePendingReviewCode,
  peopleErrorOf,
  peopleProfileErrorOf
} from '../../shared/conversations/people-wire'
import {
  readProfileIndexAsync,
  writeProfileIndexAsync
} from '../knotport-profiles/cloud-session/saved-knotport-accounts-files'
import { updateSavedKnotportAccountProfileMetadata } from '../knotport-profiles/cloud-session/saved-knotport-accounts-store'
import { patchWithResolvedAvatarVersion } from './people-avatar-mutation'
import { OFF, type Attempt, type Run } from './people-run'
import { PeopleRequestError, type PeopleSyncClient, type SyncAuth } from './people-sync-client'

export type WithSyncAuth = <T>(
  call: (auth: SyncAuth) => Promise<T>
) => Promise<{ status: 'ok'; value: T } | { status: 'off' }>

export type PeopleServicePorts = {
  client: PeopleSyncClient
  account: () => string | null
  withAuth: WithSyncAuth
  withdrawAuth?: () => WithSyncAuth
  onChanged: (snapshot: PeopleSnapshot) => void
  onAccountStateChanged?: (state: 'active' | 'off' | 'closed') => void
  onSelfProfileUpdated?: (profile: PeopleAccountProfile) => void
  contactNotes?: ContactNotesPort
}

export type ContactNotesPort = {
  read: (accountId: string) => Promise<Partial<Record<AccountId, ContactLocalNote>>>
  write: (
    accountId: string,
    person: AccountId,
    input: { remark: string; note: string }
  ) => Promise<{
    saved: ContactLocalNote | null
    all: Partial<Record<AccountId, ContactLocalNote>>
  }>
}

export async function applyRunContactNoteWrite(args: {
  run: Run
  person: AccountId
  input: { remark: string; note: string }
  port?: ContactNotesPort
  isCurrent: () => boolean
  onChanged: () => void
}): Promise<PeopleResult<ContactLocalNote | null>> {
  if (args.port) {
    const { saved, all } = await args.port.write(args.run.account, args.person, args.input)
    if (!args.isCurrent()) {
      return OFF
    }
    args.run.contactNotes = all
    args.onChanged()
    return { ok: true, value: saved }
  }
  const remark = args.input.remark.replace(/\s+/g, ' ').trim()
  const note = args.input.note.replace(/\r\n/g, '\n').trim()
  const next = { ...args.run.contactNotes }
  let saved: ContactLocalNote | null = null
  if (!remark && !note) {
    delete next[args.person]
  } else {
    saved = { remark, note, updatedAt: Date.now() }
    next[args.person] = saved
  }
  args.run.contactNotes = next
  args.onChanged()
  return { ok: true, value: saved }
}

export function loadRunContactNotes(args: {
  run: Run
  port?: ContactNotesPort
  isCurrent: () => boolean
  onChanged: () => void
}): void {
  if (!args.port) {
    return
  }
  void args.port
    .read(args.run.account)
    .then((notes) => {
      if (args.isCurrent()) {
        args.run.contactNotes = notes
        args.onChanged()
      }
    })
    .catch(() => undefined)
}

export function personFromAccountProfile(profile: PeopleAccountProfile): Person {
  return {
    kind: 'person',
    id: profile.accountId,
    knotportId: profile.knotportId,
    name: profile.displayName?.trim() || profile.knotportId || profile.accountId,
    avatar:
      profile.avatar.source === 'generated'
        ? { source: 'generated', seed: profile.avatar.seed }
        : profile.avatar
  }
}

export function applyRunSelfProfile(run: Run, profile: PeopleAccountProfile): boolean {
  run.profileAbout = profile.accountId === run.account ? profile.about : null
  if (!run.lists) {
    return false
  }
  run.lists = { ...run.lists, me: personFromAccountProfile(profile) }
  return true
}

export function readMeOrAccountProfile(
  client: PeopleSyncClient,
  auth: SyncAuth,
  existing: Person | undefined
): Promise<{ person: Person; profile: PeopleAccountProfile | null }> {
  if (existing) {
    return Promise.resolve({ person: existing, profile: null })
  }
  if (typeof client.accountProfile === 'function') {
    return client.accountProfile(auth).then((profile) => ({
      person: personFromAccountProfile(profile),
      profile
    }))
  }
  return client.me(auth).then((person) => ({ person, profile: null }))
}

export async function readAndApplyRunLists(args: {
  run: Run
  client: PeopleSyncClient
  attempt: <T>(call: (auth: SyncAuth) => Promise<T>) => Promise<Attempt<T>>
  isCurrent: () => boolean
  onSelfProfileUpdated?: (profile: PeopleAccountProfile) => void
  onChanged: () => void
}): Promise<void> {
  if (!args.isCurrent()) {
    return
  }
  const existingMe = args.run.lists?.me
  const read = await args.attempt((auth) =>
    Promise.all([
      readMeOrAccountProfile(args.client, auth, existingMe),
      args.client.contacts(auth),
      args.client.requests(auth),
      typeof args.client.permissionsDetailsList === 'function'
        ? args.client.permissionsDetailsList(auth)
        : args.client.permissionsList(auth).then((agentAccess) => ({ agentAccess, cardAccess: {} }))
    ])
  )
  if (read.ok && args.isCurrent()) {
    const [selfResult, contacts, requests, permissions] = read.value
    if (selfResult.profile?.accountId === args.run.account) {
      args.run.profileAbout = selfResult.profile.about
    } else if (!existingMe && selfResult.person.id === args.run.account) {
      args.run.profileAbout = selfResult.person.about ?? null
    }
    const hasCardAccess = Object.keys(permissions.cardAccess).length > 0
    args.run.devicePendingReview = false
    args.run.lists = {
      me: selfResult.person,
      contacts,
      requests,
      agentAccess: permissions.agentAccess,
      ...(hasCardAccess ? { cardAccess: permissions.cardAccess } : {})
    }
    for (const request of requests) {
      args.run.requesters.set(request.id, request.person.id)
    }
    if (selfResult.profile) {
      args.onSelfProfileUpdated?.(selfResult.profile)
    }
    args.onChanged()
  } else if (!read.ok && args.isCurrent() && isDevicePendingReviewCode(read.code)) {
    if (!args.run.devicePendingReview) {
      args.run.devicePendingReview = true
      args.onChanged()
    }
  }
}

export async function runPeopleAttempt<T>(args: {
  withAuth: WithSyncAuth
  call: (auth: SyncAuth) => Promise<T>
  onReached: (reachable: boolean) => void
  onOff: () => void
}): Promise<Attempt<T>> {
  try {
    const result = await args.withAuth(args.call)
    if (result.status === 'ok') {
      args.onReached(true)
      return { ok: true, value: result.value }
    }
    args.onOff()
    return { ...OFF, code: null }
  } catch (error) {
    args.onReached(error instanceof PeopleRequestError)
    if (!(error instanceof PeopleRequestError)) {
      return { ok: false, error: { kind: 'unreachable' }, code: null }
    }
    const code = error.errorCode ?? null
    return {
      ok: false,
      error: peopleErrorOf(error.statusCode, code, error.retryAfterSeconds),
      code
    }
  }
}

export async function runAccountProfileUpdate(args: {
  client: PeopleSyncClient
  withAuth: WithSyncAuth
  patch: PeopleAccountProfilePatch
  isCurrent: () => boolean
  onReached: (reachable: boolean) => void
  onOff: () => void
  onApplied: (profile: PeopleAccountProfile) => void
}): Promise<PeopleProfileUpdateResult> {
  try {
    const result = await args.withAuth((auth) =>
      patchWithResolvedAvatarVersion(args.client, auth, args.patch)
    )
    if (!args.isCurrent()) {
      return OFF
    }
    if (result.status !== 'ok') {
      args.onOff()
      return OFF
    }
    args.onReached(true)
    args.onApplied(result.value)
    return { ok: true, value: result.value }
  } catch (error) {
    args.onReached(error instanceof PeopleRequestError)
    if (!(error instanceof PeopleRequestError)) {
      return { ok: false, error: { kind: 'unreachable' } }
    }
    return {
      ok: false,
      error: peopleProfileErrorOf(
        error.statusCode,
        error.errorCode ?? null,
        error.serverMessage,
        error.retryAfterSeconds
      )
    }
  }
}

export async function syncSelfProfileToSavedAccountsAsync(
  userDataPath: string,
  profile: PeopleAccountProfile,
  onChanged: () => void
): Promise<void> {
  const index = await readProfileIndexAsync(userDataPath)
  const activeProfile = index.profiles.find((entry) => entry.id === index.activeProfileId)
  const currentCloud = activeProfile?.cloud
  if (!activeProfile || !currentCloud || currentCloud.userId !== profile.accountId) {
    return
  }
  const savedChanged = await updateSavedKnotportAccountProfileMetadata(
    activeProfile.id,
    userDataPath,
    profile.accountId,
    {
      displayName: profile.displayName,
      email: profile.primaryEmail,
      knotportId: profile.knotportId,
      avatar: profile.avatar
    }
  )
  const nextDisplayName = profile.displayName?.trim() || undefined
  const nextEmail = profile.primaryEmail?.trim() || currentCloud.email
  let profileChanged = false
  if (currentCloud.displayName !== nextDisplayName || currentCloud.email !== nextEmail) {
    const now = Date.now()
    await writeProfileIndexAsync(userDataPath, {
      ...index,
      profiles: index.profiles.map((entry) =>
        entry.id === activeProfile.id
          ? {
              ...entry,
              updatedAt: now,
              cloud: {
                ...currentCloud,
                email: nextEmail,
                ...(nextDisplayName ? { displayName: nextDisplayName } : { displayName: undefined })
              }
            }
          : entry
      )
    })
    profileChanged = true
  }
  if (savedChanged || profileChanged) {
    onChanged()
  }
}
