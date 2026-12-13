import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountIdSchema } from '../../shared/conversations/people'
import {
  CONTACT_NOTE_MAX_LENGTH,
  CONTACT_REMARK_MAX_LENGTH,
  readContactNotes,
  writeContactNote
} from './contact-notes-store'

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

  it('clamps oversized text and removes entries when both remark and note are cleared', async () => {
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
    expect(cleared.saved).toBeNull()
    expect(cleared.all[peer]).toBeUndefined()

    const reloaded = await readContactNotes('acct_owner', profileDir)
    expect(reloaded).toEqual({})
  })
})
