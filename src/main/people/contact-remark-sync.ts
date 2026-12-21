// Contact remarks between this computer and the sync service. A remark you just edited wins until the
// service stores it; after that the service's value wins, cleared ones included. Remarks from before
// syncing are uploaded once, without replacing one set or cleared elsewhere. The private note beside a
// remark never leaves this computer.
import type {
  AccountId,
  ContactLocalNote,
  ContactRemark,
  PeopleResult
} from '../../shared/conversations/people'
import type { ContactRow } from '../../shared/conversations/people-wire'
import {
  cleanContactRemark,
  editedContactNotes,
  withContactNote,
  type ContactNotes
} from './contact-notes-store'
import { OFF, type Attempt, type Run } from './people-run'
import type { PeopleSyncClient, SyncAuth } from './people-sync-client'

export type ContactNotesPort = {
  read: (accountId: string) => Promise<ContactNotes>
  update: (
    accountId: string,
    change: (notes: ContactNotes) => ContactNotes
  ) => Promise<ContactNotes>
}

export type ContactNotesContext = {
  run: Run
  /** Without one, notes last as long as the run. */
  port?: ContactNotesPort
  client: Pick<PeopleSyncClient, 'setRemark'>
  attempt: <T>(call: (auth: SyncAuth) => Promise<T>) => Promise<Attempt<T>>
  isCurrent: () => boolean
  onChanged: () => void
}

async function updateRunNotes(
  { run, port, isCurrent, onChanged }: ContactNotesContext,
  change: (notes: ContactNotes) => ContactNotes
): Promise<boolean> {
  const notes = port ? await port.update(run.account, change) : change(run.contactNotes)
  if (!isCurrent()) {
    return false
  }
  run.contactNotes = notes
  onChanged()
  return true
}

export function loadRunContactNotes({
  run,
  port,
  isCurrent,
  onChanged
}: ContactNotesContext): void {
  void port
    ?.read(run.account)
    .then((notes) => {
      if (isCurrent()) {
        run.contactNotes = notes
        onChanged()
      }
    })
    .catch(() => undefined)
}

/** Saves here first and answers at once; the service hears of a changed remark in the background. */
export async function applyRunContactNoteWrite(
  context: ContactNotesContext,
  person: AccountId,
  input: { remark: string; note: string }
): Promise<PeopleResult<ContactLocalNote | null>> {
  if (!(await updateRunNotes(context, (notes) => editedContactNotes(notes, person, input)))) {
    return OFF
  }
  uploadRunRemarks(context)
  const saved = context.run.contactNotes[person]
  return { ok: true, value: saved && (saved.remark || saved.note) ? saved : null }
}

function needsUpload(entry: ContactLocalNote | undefined): entry is ContactLocalNote {
  return entry?.remarkSync === 'pending' || Boolean(entry && !entry.remarkSync && entry.remark)
}

function withServiceRemark(
  notes: ContactNotes,
  person: AccountId,
  stored: ContactRemark
): ContactNotes {
  const entry = notes[person]
  const remark = cleanContactRemark(stored.remark)
  const { remarkUpdatedAt } = stored
  const unchanged = entry
    ? entry.remarkSync === 'synced' &&
      entry.remark === remark &&
      (entry.remarkUpdatedAt ?? null) === remarkUpdatedAt
    : !remark
  return unchanged
    ? notes
    : withContactNote(notes, person, {
        remark,
        note: entry?.note ?? '',
        updatedAt: Date.now(),
        remarkSync: 'synced',
        remarkUpdatedAt
      })
}

/** Takes in the remarks of a contact list whose read started at `readAt`, then uploads what is left. */
export async function applyRunRemarksRead(
  context: ContactNotesContext,
  rows: readonly ContactRow[],
  readAt: number
): Promise<void> {
  const { run } = context
  const synced = rows.flatMap(({ person, remark, remarkUpdatedAt = null }) =>
    remark === undefined ? [] : [{ person: person.id, remark, remarkUpdatedAt }]
  )
  run.remarkPeers = new Set(synced.map(({ person }) => person))
  if (synced.length === 0) {
    return
  }
  const applied = await updateRunNotes(context, (notes) =>
    synced.reduce(
      (next, { person, ...stored }) =>
        needsUpload(next[person]) || (run.remarkStoredAt.get(person) ?? 0) > readAt
          ? next
          : withServiceRemark(next, person, stored),
      notes
    )
  ).catch(() => false)
  if (applied) {
    uploadRunRemarks(context)
  }
}

/** One pass at a time, so a later edit reaches the service after the earlier one. */
function uploadRunRemarks(context: ContactNotesContext): void {
  context.run.remarkUploads = context.run.remarkUploads
    .then(() => uploadOnce(context))
    // What a failed save leaves unmarked is sent again after the next contact list.
    .catch(() => undefined)
}

async function uploadOnce(context: ContactNotesContext): Promise<void> {
  const { run, client, attempt, isCurrent } = context
  for (const person of run.remarkPeers) {
    const sent = run.contactNotes[person]
    if (!isCurrent()) {
      return
    }
    if (!needsUpload(sent)) {
      continue
    }
    const stored = await attempt((auth) =>
      client.setRemark(auth, person, {
        remark: sent.remark || null,
        onlyIfUnset: sent.remarkSync !== 'pending'
      })
    )
    if (!isCurrent()) {
      return
    }
    if (!stored.ok) {
      if (stored.code === null || stored.error.kind === 'rate-limited') {
        return
      }
      // Refused for this contact alone, such as one removed since the list was read.
      continue
    }
    run.remarkStoredAt.set(person, ++run.remarkClock)
    await updateRunNotes(context, (notes) => {
      const current = notes[person]
      return current?.remark === sent.remark && current.remarkSync === sent.remarkSync
        ? withServiceRemark(notes, person, stored.value)
        : notes
    })
  }
}
