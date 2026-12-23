import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CollaborationDocument } from '../../../shared/conversations/collaboration-document-wire'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { DocumentDrafts } from './document-drafts'

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const target = {
  accountId: AccountIdSchema.parse('acct_test_1'),
  spaceId: uuid(1),
  documentId: uuid(2)
}
const otherAccount = { ...target, accountId: AccountIdSchema.parse('acct_test_2') }

let folder: string
let drafts: DocumentDrafts

function doc(write = true): CollaborationDocument {
  return {
    version: 1,
    audience: 'space',
    latestSequence: '0',
    format: 'markdown-v1',
    encryption: 'hosted-v1',
    createdBy: null,
    spaceId: target.spaceId,
    documentId: target.documentId,
    title: 'Launch spec',
    updatedAt: '2026-01-01T00:00:00.000Z',
    permissions: { role: write ? 'editor' : 'viewer', manage: false, write, comment: write }
  }
}

function save(at = target, sequence = '1', acknowledged: string[] = []): void {
  drafts.checkpoint({
    ...at,
    checkpoint: { document: doc(), sequence, update: 'AAAA' },
    acknowledged
  })
}

function queue(n: number, text = `edit ${n}`): void {
  drafts.enqueue({ ...target, update: { updateId: uuid(n), update: 'AAAA', text } })
}

const openStore = (): Promise<DocumentDrafts> =>
  DocumentDrafts.open(join(folder, 'nested', 'drafts.sqlite'))

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'document-drafts-'))
  drafts = await openStore()
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('DocumentDrafts', () => {
  it('queues edits, batches them under one stable ID and clears only what was accepted', () => {
    queue(10)
    queue(11)
    queue(11)
    const batch = drafts.prepare(target)
    expect(batch.map((update) => update.updateId)).toEqual([uuid(10), uuid(11)])
    queue(12)
    expect(drafts.prepare(target)).toEqual(batch)
    save(target, '2', [uuid(10), uuid(11)])
    expect(drafts.load(target)).toMatchObject({
      checkpoint: { sequence: '2' },
      updates: [{ updateId: uuid(12), text: 'edit 12' }],
      blocked: false
    })
  })

  it('never replaces a saved copy with an older one', () => {
    save(target, '5')
    save(target, '4')
    expect(drafts.load(target).checkpoint?.sequence).toBe('5')
  })

  it('keeps the queue when the app restarts', async () => {
    queue(10, 'offline words')
    const reopened = await openStore()
    expect(reopened.load(target).updates.map((update) => update.text)).toEqual(['offline words'])
  })

  it('hides every saved copy after an access notice until each one is checked', async () => {
    save()
    expect(drafts.listCached(target)).toHaveLength(1)
    expect(drafts.suspendCheckpoints(target.accountId)).toEqual([target])
    expect(drafts.listCached(target)).toEqual([])
    expect((await openStore()).load(target).checkpoint).toBeNull()
    drafts.confirmAccess(target, doc())
    expect(drafts.load(target).checkpoint?.document.title).toBe('Launch spec')
  })

  it('turns a queue into recoverable text when access is confirmed as read only', () => {
    save()
    queue(10, 'mine')
    drafts.suspendCheckpoints(target.accountId)
    drafts.confirmAccess(target, doc(false))
    expect(drafts.load(target)).toMatchObject({
      checkpoint: null,
      blocked: true,
      updates: [{ text: 'mine' }]
    })
    expect(drafts.prepare(target)).toEqual([])
    drafts.discard(target)
    expect(drafts.load(target)).toEqual({ checkpoint: null, updates: [], blocked: false })
  })

  it('clears the saved copies of one account only', () => {
    save()
    save(otherAccount)
    drafts.clearAccount(target.accountId)
    expect(drafts.load(target).checkpoint).toBeNull()
    expect(drafts.load(otherAccount).checkpoint).not.toBeNull()
  })
})
