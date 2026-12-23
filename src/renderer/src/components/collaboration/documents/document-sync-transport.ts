import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type { CollaborationDocumentResult } from '../../../../../shared/conversations/collaboration-document-wire'
import type { CollaborationDocumentLocalInput } from '../../../../../shared/conversations/collaboration-document-local-wire'

export type DocumentsApi = CollaborationApi['documents']
type Target = CollaborationDocumentLocalInput<'load'>

export class DocumentSyncError extends Error {
  constructor(
    readonly code: string,
    readonly status: number
  ) {
    super(code)
  }
}

export type DocumentSyncFailure = {
  code: string
  kind: 'refused' | 'missing' | 'offline' | 'throttled' | 'failed'
}

export function documentSyncFailure(error: unknown): DocumentSyncFailure {
  if (!(error instanceof DocumentSyncError)) {
    return { code: 'LOCAL_SAVE_FAILED', kind: 'failed' }
  }
  const { code, status } = error
  if (status === 403 && code !== 'COLLABORATION_UNAVAILABLE') {
    return { code, kind: 'refused' }
  }
  if (status === 404 && code !== 'COLLABORATION_UNAVAILABLE') {
    return { code, kind: 'missing' }
  }
  if (status === 429) {
    return { code, kind: 'throttled' }
  }
  return { code, kind: status >= 500 && code !== 'INVALID_RESPONSE' ? 'offline' : 'failed' }
}

export function unwrap<T>(result: CollaborationDocumentResult<T>): T {
  if (!result.ok) {
    throw new DocumentSyncError(result.error.code, result.error.status)
  }
  return result.value
}

export async function pullDocumentChanges(
  api: DocumentsApi,
  { accountId, ...target }: Target,
  after: string,
  apply: (update: string) => void,
  active: () => boolean
): Promise<string> {
  let cursor = after
  let hasMore: boolean
  do {
    const page = unwrap(await api.pull({ ...target, after: cursor }, accountId))
    if (!active()) {
      return cursor
    }
    if (page.hasMore && BigInt(page.nextSequence) <= BigInt(cursor)) {
      throw new DocumentSyncError('INVALID_RESPONSE', 502)
    }
    if (page.snapshot) {
      apply(page.snapshot.update)
    }
    for (const update of page.updates) {
      apply(update.update)
    }
    cursor = page.nextSequence
    hasMore = page.hasMore
  } while (hasMore)
  return cursor
}

export async function submitDocumentChanges(api: DocumentsApi, input: Target) {
  const { accountId, ...target } = input
  const pending = await api.drafts.prepare(input)
  const operationId = pending[0]?.batchId
  if (!operationId) {
    return null
  }
  const updates = pending.map(({ updateId, update }) => ({ updateId, update }))
  const pushed = unwrap(await api.push({ ...target, operationId, updates }, accountId))
  const acknowledged = new Set(pushed.accepted.map((update) => update.updateId))
  if (
    acknowledged.size !== updates.length ||
    updates.some(({ updateId }) => !acknowledged.has(updateId))
  ) {
    throw new DocumentSyncError('INVALID_RESPONSE', 502)
  }
  return { ...pushed, updates }
}
