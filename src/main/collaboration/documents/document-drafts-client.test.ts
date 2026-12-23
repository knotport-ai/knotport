import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import { DocumentDraftsClient } from './document-drafts-client'
import { closeDocumentDrafts, handleDocumentDraftsRequest } from './document-drafts-worker-entry'

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const target = {
  accountId: AccountIdSchema.parse('acct_test_1'),
  spaceId: uuid(1),
  documentId: uuid(2)
}
const edit = (n: number) => ({
  ...target,
  update: { updateId: uuid(n), update: 'AAAA', text: `edit ${n}` }
})

let folder: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'document-drafts-client-'))
})

afterEach(async () => {
  closeDocumentDrafts()
  await rm(folder, { recursive: true, force: true })
})

describe('DocumentDraftsClient', () => {
  it('keeps the order edits were made in and reads them back', async () => {
    const { factory, controls } = inProcessWorker(handleDocumentDraftsRequest)
    const drafts = new DocumentDraftsClient(() => join(folder, 'drafts.sqlite'), factory)

    await Promise.all([10, 11, 12].map((n) => drafts.call('enqueue', edit(n))))

    const { updates } = await drafts.call('load', target)
    expect(updates.map((update) => update.text)).toEqual(['edit 10', 'edit 11', 'edit 12'])
    expect(controls.spawned).toBe(1)
  })

  it('rejects an edit it could not save, then saves the next one with a new worker', async () => {
    const { factory, controls } = inProcessWorker(handleDocumentDraftsRequest)
    const drafts = new DocumentDraftsClient(() => join(folder, 'drafts.sqlite'), factory)
    controls.crashesOn = (request) => request.operation === 'enqueue'

    await expect(drafts.call('enqueue', edit(10))).rejects.toThrow(/exited/)

    controls.crashesOn = () => false
    await drafts.call('enqueue', edit(11))
    const { updates } = await drafts.call('load', target)
    expect(updates.map((update) => update.text)).toEqual(['edit 11'])
    expect(controls.spawned).toBe(2)
  })

  it('reports a database that cannot be opened instead of pretending to save', async () => {
    const { factory } = inProcessWorker(handleDocumentDraftsRequest)
    const drafts = new DocumentDraftsClient(() => folder, factory)

    await expect(drafts.call('enqueue', edit(10))).rejects.toThrow()
  })
})
