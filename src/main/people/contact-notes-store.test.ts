import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountIdSchema, type AccountId } from '../../shared/conversations/people'
import {
  CONTACT_NOTE_MAX_LENGTH,
  CONTACT_REMARK_MAX_LENGTH,
  cleanContactRemark,
  editedContactNotes,
  readContactNotes,
  updateContactNotes
} from './contact-notes-store'

async function writeContactNote(
  owner: string,
  person: AccountId,
  input: { remark: string; note: string },
  profileDir: string
) {
  const all = await updateContactNotes(
    owner,
    (notes) => editedContactNotes(notes, person, input),
    profileDir
  )
  return { saved: all[person], all }
}

describe('contact-notes-store', () => {
  let profileDir: string

  beforeEach(async () => {
    profileDir = await mkdtemp(join(tmpdir(), 'knotport-contact-notes-'))
  })

  afterEach(async () => {
    await rm(profileDir, { recursive: true, force: true })
  })

  it('persists remark and private note per account and contact across reads', async () => {
    const peerA = AccountIdSchema.parse('acct_peer_a')
    const peerB = AccountIdSchema.parse('acct_peer_b')

    const first = await writeContactNote(
      'acct_owner_1',
      peerA,
      { remark: '  UFish   Lead  ', note: 'Met at AI infra summit\r\nFollow up Friday  ' },
      profileDir
    )
    expect(first.saved?.remark).toBe('UFish Lead')
    expect(first.saved?.note).toBe('Met at AI infra summit\nFollow up Friday')

    await writeContactNote(
      'acct_owner_2',
      peerB,
      { remark: 'Other account alias', note: '' },
      profileDir
    )

    const owner1Notes = await readContactNotes('acct_owner_1', profileDir)
    expect(owner1Notes[peerA]?.remark).toBe('UFish Lead')
    expect(owner1Notes[peerA]?.note).toBe('Met at AI infra summit\nFollow up Friday')
    expect(owner1Notes[peerB]).toBeUndefined()

    const owner2Notes = await readContactNotes('acct_owner_2', profileDir)
    expect(owner2Notes[peerB]?.remark).toBe('Other account alias')
    expect(owner2Notes[peerA]).toBeUndefined()
  })

  it('clamps oversized text and keeps a cleared remark only until it is synced', async () => {
    const peer = AccountIdSchema.parse('acct_peer_clamp')
    const longRemark = 'R'.repeat(CONTACT_REMARK_MAX_LENGTH + 25)
    const longNote = 'N'.repeat(CONTACT_NOTE_MAX_LENGTH + 50)

    const saved = await writeContactNote(
      'acct_owner',
      peer,
      { remark: longRemark, note: longNote },
      profileDir
    )
    expect(saved.saved?.remark).toHaveLength(CONTACT_REMARK_MAX_LENGTH)
    expect(saved.saved?.note).toHaveLength(CONTACT_NOTE_MAX_LENGTH)

    const cleared = await writeContactNote(
      'acct_owner',
      peer,
      { remark: '   ', note: '' },
      profileDir
    )
    expect(cleared.saved).toMatchObject({ remark: '', note: '', remarkSync: 'pending' })
    expect(await readContactNotes('acct_owner', profileDir)).toEqual(cleared.all)

    await writeContactNote('acct_other', peer, { remark: '', note: 'Note only' }, profileDir)
    const noteCleared = await writeContactNote(
      'acct_other',
      peer,
      { remark: '', note: '' },
      profileDir
    )
    expect(noteCleared.all).toEqual({})
  })

  it('never leaves text the service refuses: half an emoji or a NUL', () => {
    const emoji = '\u{1F600}'
    expect(cleanContactRemark(`${'a'.repeat(79)}${emoji}`)).toBe('a'.repeat(79))
    expect(cleanContactRemark(`${'a'.repeat(78)}${emoji}b`)).toBe(`${'a'.repeat(78)}${emoji}`)
    expect(cleanContactRemark(`Mei ${emoji.slice(0, 1)} Lin\0`)).toBe('Mei Lin')
    expect(cleanContactRemark(null)).toBe('')
  })

  it('keeps every one of several overlapping changes', async () => {
    const people = ['a', 'b', 'c', 'd'].map((id) => AccountIdSchema.parse(`acct_peer_${id}`))
    await Promise.all(
      people.map((person) =>
        writeContactNote('acct_owner', person, { remark: `For ${person}`, note: '' }, profileDir)
      )
    )
    const notes = await readContactNotes('acct_owner', profileDir)
    expect(people.map((person) => notes[person]?.remark)).toEqual(people.map((p) => `For ${p}`))
  })

  it('refuses to write over a file it could not read', async () => {
    await mkdir(join(profileDir, 'people-contact-notes.json'))
    const peer = AccountIdSchema.parse('acct_peer')
    await expect(
      writeContactNote('acct_owner', peer, { remark: 'Lin', note: '' }, profileDir)
    ).rejects.toThrow()
  })
})
