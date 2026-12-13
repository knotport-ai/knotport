// Per-account local remark (alias) and personal note storage for People contacts.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AccountId, ContactLocalNote } from '../../shared/conversations/people'
import { getKnotportProfileListState } from '../knotport-profiles/profile-index-store'
import { getKnotportProfileDirectory } from '../knotport-profiles/profile-storage-paths'

const CONTACT_NOTES_FILE_NAME = 'people-contact-notes.json'
export const CONTACT_REMARK_MAX_LENGTH = 80
export const CONTACT_NOTE_MAX_LENGTH = 400

type ContactNotesFile = {
  version: 1
  accounts: Record<string, Record<string, ContactLocalNote>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanSingleLine(value: string | undefined, maxLength: number): string {
  if (!value) {
    return ''
  }
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxLength ? normalized : normalized.slice(0, maxLength).trimEnd()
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

async function readStoreFile(profileDir?: string): Promise<ContactNotesFile> {
  const filePath = getContactNotesFilePath(profileDir)
  let rawText: string
  try {
    rawText = await readFile(filePath, 'utf8')
  } catch {
    return { version: 1, accounts: {} }
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!isRecord(parsed) || !isRecord(parsed.accounts)) {
      return { version: 1, accounts: {} }
    }
    const accounts: Record<string, Record<string, ContactLocalNote>> = {}
    for (const [accountId, entries] of Object.entries(parsed.accounts)) {
      if (!isRecord(entries)) {
        continue
      }
      const perAccount: Record<string, ContactLocalNote> = {}
      for (const [peerId, rawEntry] of Object.entries(entries)) {
        if (!isRecord(rawEntry)) {
          continue
        }
        const remark = cleanSingleLine(
          typeof rawEntry.remark === 'string' ? rawEntry.remark : '',
          CONTACT_REMARK_MAX_LENGTH
        )
        const note = cleanMultiLine(
          typeof rawEntry.note === 'string' ? rawEntry.note : '',
          CONTACT_NOTE_MAX_LENGTH
        )
        if (!remark && !note) {
          continue
        }
        const updatedAt =
          typeof rawEntry.updatedAt === 'number' && Number.isFinite(rawEntry.updatedAt)
            ? rawEntry.updatedAt
            : Date.now()
        perAccount[peerId] = { remark, note, updatedAt }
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

async function writeStoreFile(data: ContactNotesFile, profileDir?: string): Promise<void> {
  const filePath = getContactNotesFilePath(profileDir)
  await mkdir(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`
  await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tempPath, filePath)
}

export async function readContactNotes(
  accountId: string,
  profileDir?: string
): Promise<Partial<Record<AccountId, ContactLocalNote>>> {
  const store = await readStoreFile(profileDir)
  const entries = store.accounts[accountId]
  return entries ? { ...entries } : {}
}

export async function writeContactNote(
  accountId: string,
  peerAccountId: AccountId,
  input: { remark?: string; note?: string },
  profileDir?: string
): Promise<{
  saved: ContactLocalNote | null
  all: Partial<Record<AccountId, ContactLocalNote>>
}> {
  const store = await readStoreFile(profileDir)
  const nextAccountNotes: Record<string, ContactLocalNote> = {
    ...store.accounts[accountId]
  }
  const remark = cleanSingleLine(input.remark, CONTACT_REMARK_MAX_LENGTH)
  const note = cleanMultiLine(input.note, CONTACT_NOTE_MAX_LENGTH)
  let saved: ContactLocalNote | null = null
  if (!remark && !note) {
    delete nextAccountNotes[peerAccountId]
  } else {
    saved = { remark, note, updatedAt: Date.now() }
    nextAccountNotes[peerAccountId] = saved
  }
  if (Object.keys(nextAccountNotes).length === 0) {
    delete store.accounts[accountId]
  } else {
    store.accounts[accountId] = nextAccountNotes
  }
  await writeStoreFile(store, profileDir)
  return { saved, all: { ...nextAccountNotes } }
}
