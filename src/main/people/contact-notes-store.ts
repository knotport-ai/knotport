// Per-account remark (alias) and private note storage for People contacts: the remarks' offline cache,
// with what is still to be synced, and the only copy of the notes.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  AccountIdSchema,
  type AccountId,
  type ContactLocalNote
} from '../../shared/conversations/people'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { getKnotportProfileListState } from '../knotport-profiles/profile-index-store'
import { getKnotportProfileDirectory } from '../knotport-profiles/profile-storage-paths'

const CONTACT_NOTES_FILE_NAME = 'people-contact-notes.json'
export const CONTACT_REMARK_MAX_LENGTH = 80
export const CONTACT_NOTE_MAX_LENGTH = 400

export type ContactNotes = Partial<Record<AccountId, ContactLocalNote>>

type ContactNotesFile = {
  version: 1
  accounts: Record<string, ContactNotes>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function withoutUnsendable(value: string): string {
  return value.replaceAll('\0', '').replace(/\p{Surrogate}/gu, '')
}

/** A remark as the sync service accepts it: it refuses NUL and half of a surrogate pair, which
 *  shortening can leave behind and older entries may already hold. */
export function cleanContactRemark(value: string | null | undefined): string {
  const clipped = withoutUnsendable(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CONTACT_REMARK_MAX_LENGTH)
  return withoutUnsendable(clipped).trimEnd()
}

function cleanMultiLine(value: string | undefined, maxLength: number): string {
  if (!value) {
    return ''
  }
  const normalized = value.replace(/\r\n/g, '\n').trim()
  return normalized.length <= maxLength ? normalized : normalized.slice(0, maxLength).trimEnd()
}

export function getContactNotesFilePath(profileDir?: string): string {
  if (profileDir) {
    return join(profileDir, CONTACT_NOTES_FILE_NAME)
  }
  const { activeProfileId } = getKnotportProfileListState()
  return join(getKnotportProfileDirectory(activeProfileId), CONTACT_NOTES_FILE_NAME)
}

async function readStoreFile(filePath: string): Promise<ContactNotesFile> {
  let rawText: string
  try {
    rawText = await readFile(filePath, 'utf8')
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'ENOENT') {
      // Read as empty, the next write would erase every note.
      throw error
    }
    return { version: 1, accounts: {} }
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!isRecord(parsed) || !isRecord(parsed.accounts)) {
      return { version: 1, accounts: {} }
    }
    const accounts: ContactNotesFile['accounts'] = {}
    for (const [accountId, entries] of Object.entries(parsed.accounts)) {
      if (!isRecord(entries)) {
        continue
      }
      const perAccount: ContactNotes = {}
      for (const [peerId, rawEntry] of Object.entries(entries)) {
        const person = AccountIdSchema.safeParse(peerId)
        if (!person.success || !isRecord(rawEntry)) {
          continue
        }
        const remark = cleanContactRemark(
          typeof rawEntry.remark === 'string' ? rawEntry.remark : null
        )
        const note = cleanMultiLine(
          typeof rawEntry.note === 'string' ? rawEntry.note : '',
          CONTACT_NOTE_MAX_LENGTH
        )
        const remarkSync =
          rawEntry.remarkSync === 'pending' || rawEntry.remarkSync === 'synced'
            ? rawEntry.remarkSync
            : undefined
        // A cleared remark still has to reach the service, even with no note beside it.
        if (!remark && !note && remarkSync !== 'pending') {
          continue
        }
        const updatedAt =
          typeof rawEntry.updatedAt === 'number' && Number.isFinite(rawEntry.updatedAt)
            ? rawEntry.updatedAt
            : Date.now()
        perAccount[person.data] = {
          remark,
          note,
          updatedAt,
          ...(remarkSync ? { remarkSync } : {}),
          ...(typeof rawEntry.remarkUpdatedAt === 'string'
            ? { remarkUpdatedAt: rawEntry.remarkUpdatedAt }
            : {})
        }
      }
      if (Object.keys(perAccount).length > 0) {
        accounts[accountId] = perAccount
      }
    }
    return { version: 1, accounts }
  } catch {
    return { version: 1, accounts: {} }
  }
}

async function writeStoreFile(filePath: string, data: ContactNotesFile): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`
  await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tempPath, filePath)
}

let storeAccess: Promise<unknown> = Promise.resolve()

/** One read or read-and-write at a time, so an edit and a sync result cannot overwrite each other. */
function exclusively<T>(work: () => Promise<T>): Promise<T> {
  const result = storeAccess.then(work)
  storeAccess = result.catch(() => undefined)
  return result
}

export function readContactNotes(accountId: string, profileDir?: string): Promise<ContactNotes> {
  const filePath = getContactNotesFilePath(profileDir)
  return exclusively(async () => (await readStoreFile(filePath)).accounts[accountId] ?? {})
}

/** Saves what `change` makes of the account's stored entries, or nothing when it returns them as is. */
export function updateContactNotes(
  accountId: string,
  change: (notes: ContactNotes) => ContactNotes,
  profileDir?: string
): Promise<ContactNotes> {
  // Resolved now, since the active profile can change while this waits its turn.
  const filePath = getContactNotesFilePath(profileDir)
  return exclusively(async () => {
    const store = await readStoreFile(filePath)
    const stored = store.accounts[accountId] ?? {}
    const next = change(stored)
    if (next === stored) {
      return stored
    }
    if (Object.keys(next).length === 0) {
      delete store.accounts[accountId]
    } else {
      store.accounts[accountId] = next
    }
    await writeStoreFile(filePath, store)
    return next
  })
}

/** Your edit of one contact's remark and note. Only a changed remark is left for the service. */
export function editedContactNotes(
  notes: ContactNotes,
  person: AccountId,
  input: { remark: string; note: string }
): ContactNotes {
  const previous = notes[person]
  const remark = cleanContactRemark(input.remark)
  const note = cleanMultiLine(input.note, CONTACT_NOTE_MAX_LENGTH)
  return withContactNote(notes, person, {
    ...previous,
    remark,
    note,
    updatedAt: Date.now(),
    ...(remark === (previous?.remark ?? '') ? {} : { remarkSync: 'pending' })
  })
}

/** `notes` with one entry replaced, or dropped once it holds nothing to show or send. */
export function withContactNote(
  notes: ContactNotes,
  person: AccountId,
  entry: ContactLocalNote
): ContactNotes {
  const next = { ...notes, [person]: entry }
  if (!entry.remark && !entry.note && entry.remarkSync !== 'pending') {
    delete next[person]
  }
  return next
}
