import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import type {
  CollaborationDocument,
  CollaborationDocumentTarget
} from '../../shared/conversations/collaboration-document-wire'
import {
  COLLABORATION_DOCUMENT_DRAFT_CHANNEL,
  collaborationDocumentLocalOperations as schemas
} from '../../shared/conversations/collaboration-document-local-wire'
import { DocumentDraftsClient } from '../collaboration/documents/document-drafts-client'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { isTrustedUIRendererMainFrame } from './ui'

function parseDraftRequest(operation: unknown, raw: unknown) {
  switch (operation) {
    case 'listCached':
      return { operation, input: schemas.listCached.parse(raw) } as const
    case 'enqueue':
      return { operation, input: schemas.enqueue.parse(raw) } as const
    case 'checkpoint':
      return { operation, input: schemas.checkpoint.parse(raw) } as const
    case 'load':
    case 'prepare':
    case 'discard':
    case 'removeCheckpoint':
      return { operation, input: schemas[operation].parse(raw) } as const
    default:
      throw new Error('Invalid document draft operation.')
  }
}

function runDraftRequest(
  drafts: DocumentDraftsClient,
  { operation, input }: ReturnType<typeof parseDraftRequest>
): Promise<unknown> {
  switch (operation) {
    case 'listCached':
      return drafts.call(operation, input)
    case 'enqueue':
      return drafts.call(operation, input)
    case 'checkpoint':
      if (
        input.checkpoint.document.documentId !== input.documentId ||
        input.checkpoint.document.spaceId !== input.spaceId
      ) {
        throw new Error('The checkpoint belongs to another document.')
      }
      return drafts.call(operation, input)
    case 'load':
    case 'prepare':
    case 'discard':
    case 'removeCheckpoint':
      return drafts.call(operation, input)
  }
}

export function registerCollaborationDocumentDrafts(
  account: () => string | null,
  checkAccess: (
    accountId: string,
    target: CollaborationDocumentTarget
  ) => Promise<CollaborationDocument | null | undefined>
) {
  let previousAccount = account()
  let generation = 0
  let review = 0
  const databasePath = () =>
    join(getProfileUserDataPath(), 'collaboration', 'document-drafts.sqlite')
  const hasDrafts = () =>
    access(databasePath()).then(
      () => true,
      () => false
    )
  const drafts = new DocumentDraftsClient(databasePath)

  async function revalidate(accountId: string): Promise<void> {
    const pass = ++review
    const current = () => pass === review && account() === accountId
    if (!(await hasDrafts()) || !current()) {
      return
    }
    for (const target of await drafts.call('suspendCheckpoints', accountId)) {
      if (!current()) {
        return
      }
      const document = await checkAccess(accountId, target)
      if (!current()) {
        return
      }
      if (document === null) {
        await drafts.call('removeCheckpoint', target)
      } else if (document) {
        await drafts.call('confirmAccess', target, document)
      }
    }
  }

  ipcMain.handle(
    COLLABORATION_DOCUMENT_DRAFT_CHANNEL,
    async (event, operation: unknown, raw: unknown) => {
      if (!isTrustedUIRendererMainFrame(event)) {
        throw new Error('Document drafts are unavailable.')
      }
      const request = parseDraftRequest(operation, raw)
      const { accountId } = request.input
      if (account() !== accountId) {
        throw new Error('The active account changed.')
      }
      const epoch = generation
      const value = await runDraftRequest(drafts, request)
      if (epoch !== generation || account() !== accountId) {
        throw new Error('The active account changed.')
      }
      return value
    }
  )

  function accountChanged(): void {
    const nextAccount = account()
    if (previousAccount !== nextAccount) {
      generation++
      review++
      const leaving = previousAccount
      previousAccount = nextAccount
      if (leaving) {
        void hasDrafts()
          .then((exists) => (exists ? drafts.call('clearAccount', leaving) : undefined))
          .catch(() => undefined)
      }
    }
  }
  return { accountChanged, revalidate }
}
