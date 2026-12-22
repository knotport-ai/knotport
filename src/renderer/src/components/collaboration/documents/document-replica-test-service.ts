// An in-memory stand-in for the shared doc service and this device's saved drafts.
import * as Y from 'yjs'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type {
  CollaborationDocument,
  CollaborationDocumentResult
} from '../../../../../shared/conversations/collaboration-document-wire'
import type {
  CollaborationDocumentLocalState,
  CollaborationDocumentLocalUpdate
} from '../../../../../shared/conversations/collaboration-document-local-wire'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { decodeDocumentBytes, DOCUMENT_MARKDOWN, encodeDocumentBytes } from './document-yjs'

type DocumentsApi = CollaborationApi['documents']
type Notice = Parameters<Parameters<DocumentsApi['subscribe']>[0]>[0]
type Update = { updateId: string; update: string; sequence: string; actorAccountId: null }

export const TEST_TARGET = {
  spaceId: '00000000-0000-4000-8000-000000000001',
  documentId: '00000000-0000-4000-8000-000000000002'
}
export const TEST_ACCOUNT = AccountIdSchema.parse('acct_test_1')

export function testDocument(
  permissions: Partial<CollaborationDocument['permissions']> = {}
): CollaborationDocument {
  return {
    ...TEST_TARGET,
    title: 'Launch spec',
    version: 1,
    audience: 'space',
    latestSequence: '0',
    format: 'markdown-v1',
    encryption: 'hosted-v1',
    createdBy: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    permissions: { role: 'editor', manage: false, write: true, comment: true, ...permissions }
  }
}

export class TestDocumentService {
  readonly log: Update[] = []
  readonly calls: string[] = []
  readonly pushedOperations: string[] = []
  record: CollaborationDocument = testDocument()
  /** Answers every call with this instead, while set. */
  failure: { code: string; status: number } | null = null
  pushFailure: { code: string; status: number } | null = null
  /** Accepts the next push but loses the answer on the way back. */
  dropNextPushReply = false
  private readonly listeners = new Set<(notice: Notice) => void>()
  private generation = 0

  text(): string {
    const doc = new Y.Doc()
    for (const { update } of this.log) {
      Y.applyUpdate(doc, decodeDocumentBytes(update))
    }
    return doc.getText(DOCUMENT_MARKDOWN).toString()
  }

  /** Someone else's edit, computed against everything the service has. */
  writeAsPeer(edit: (text: Y.Text) => void): void {
    const doc = new Y.Doc()
    for (const { update } of this.log) {
      Y.applyUpdate(doc, decodeDocumentBytes(update))
    }
    const before = Y.encodeStateVector(doc)
    edit(doc.getText(DOCUMENT_MARKDOWN))
    this.append(`peer-${this.log.length}`, encodeDocumentBytes(Y.encodeStateAsUpdate(doc, before)))
  }

  notify(collections: Notice['collections'] = ['documents']): void {
    this.generation += 1
    for (const listener of this.listeners) {
      listener({ accountId: TEST_ACCOUNT, generation: this.generation, collections })
    }
  }

  private append(updateId: string, update: string): Update {
    const known = this.log.find((entry) => entry.updateId === updateId)
    if (known) {
      return known
    }
    const entry = { updateId, update, sequence: String(this.log.length + 1), actorAccountId: null }
    this.log.push(entry)
    return entry
  }

  private answer<T>(name: string, value: () => T): CollaborationDocumentResult<T> {
    this.calls.push(name)
    const failure = this.failure ?? (name === 'push' ? this.pushFailure : null)
    return failure ? { ok: false, error: failure } : { ok: true, value: value() }
  }

  api(drafts: TestDrafts): DocumentsApi {
    const api = {
      drafts,
      subscribe: (listener: (notice: Notice) => void) => {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      get: async () => this.answer('get', () => this.record),
      pull: async ({ after }: { after: string }) =>
        this.answer('pull', () => ({
          snapshot: null,
          updates: this.log.slice(Number(after)),
          nextSequence: String(this.log.length),
          hasMore: false
        })),
      push: async (input: {
        operationId: string
        updates: { updateId: string; update: string }[]
      }) => {
        const reply = this.answer('push', () => {
          this.pushedOperations.push(input.operationId)
          const accepted = input.updates.map(({ updateId, update }) => ({
            updateId,
            sequence: this.append(updateId, update).sequence
          }))
          return { accepted, latestSequence: String(this.log.length) }
        })
        if (reply.ok && this.dropNextPushReply) {
          this.dropNextPushReply = false
          return { ok: false, error: { code: 'OFFLINE', status: 503 } }
        }
        return reply
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a replica calls only the operations above.
    return api as unknown as DocumentsApi
  }
}

/** Mirrors the main process store: queued edits outlive a replica, one batch ID per attempt. */
export class TestDrafts {
  checkpointed: CollaborationDocumentLocalState['checkpoint'] = null
  updates: CollaborationDocumentLocalUpdate[] = []
  isBlocked = false

  load = async (): Promise<CollaborationDocumentLocalState> => ({
    checkpoint: this.checkpointed,
    updates: [...this.updates],
    blocked: this.isBlocked
  })

  enqueue = async ({
    update
  }: {
    update: { updateId: string; update: string; text: string }
  }): Promise<void> => {
    this.updates.push({ ...update, batchId: null })
  }

  prepare = async (): Promise<CollaborationDocumentLocalUpdate[]> => {
    const first = this.updates[0]
    if (!first || this.isBlocked) {
      return []
    }
    const batchId = first.batchId ?? first.updateId
    if (!first.batchId) {
      this.updates = this.updates.map((update) => ({ ...update, batchId }))
    }
    return this.updates.filter((update) => update.batchId === batchId)
  }

  checkpoint = async (input: {
    checkpoint: NonNullable<CollaborationDocumentLocalState['checkpoint']>
    acknowledged: string[]
  }): Promise<void> => {
    this.checkpointed = input.checkpoint
    this.updates = this.updates.filter(({ updateId }) => !input.acknowledged.includes(updateId))
  }

  removeCheckpoint = async (): Promise<void> => {
    this.checkpointed = null
    this.isBlocked = this.updates.length > 0
  }

  discard = async (): Promise<void> => {
    this.updates = []
    this.isBlocked = false
  }

  listCached = async (): Promise<CollaborationDocument[]> => []
}
