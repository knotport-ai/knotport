// Maps the Shared with me operations onto `window.api.collaboration`, turning failed results into
// `CollaborationRequestError` and supplying operation IDs (main retries reuse the same ID).
import type { CollaborationApi } from '../../../../preload/api/collaboration/collaboration-bridge'
import type {
  CollaborationError,
  CollaborationResult,
  SpaceFile
} from '../../../../shared/conversations/collaboration-wire'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { PublishVersionResult, SharedSpacesApi } from './shared-spaces-model'

export class CollaborationRequestError extends Error {
  readonly code: string
  readonly status: number
  readonly details: CollaborationError['details']

  constructor(error: CollaborationError) {
    super(error.code)
    this.name = 'CollaborationRequestError'
    this.code = error.code
    this.status = error.status
    this.details = error.details
  }
}

async function unwrap<T>(pending: Promise<CollaborationResult<T>>): Promise<T> {
  const result = await pending
  if (!result.ok) {
    throw new CollaborationRequestError(result.error)
  }
  return result.value
}

const PAGE_LIMIT = 100
const MAX_PAGES = 10

async function collect<T>(
  load: (
    cursor: string | undefined
  ) => Promise<CollaborationResult<{ items: T[]; nextCursor: string | null }>>
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const value = await unwrap(load(cursor))
    items.push(...value.items)
    if (!value.nextCursor) {
      break
    }
    cursor = value.nextCursor
  }
  return items
}

const operationId = (): string => createNonSecureContextUuid()

async function commitResult(
  pending: Promise<CollaborationResult<SpaceFile>>
): Promise<PublishVersionResult> {
  const result = await pending
  if (result.ok) {
    return { status: 'published', file: result.value }
  }
  if (result.error.code === 'FILE_VERSION_CONFLICT' && result.error.details?.uploadId) {
    return {
      status: 'conflict',
      uploadId: result.error.details.uploadId,
      currentRevisionId: result.error.details.currentRevisionId ?? null,
      expiresAt: result.error.details.expiresAt ?? null
    }
  }
  throw new CollaborationRequestError(result.error)
}

/** With `accountId`, main refuses every call once another account is signed in. */
export function createSharedSpacesApi(api: CollaborationApi, accountId?: string): SharedSpacesApi {
  const as =
    <Input, Output>(call: (input: Input, account?: string) => Output) =>
    (input: Input): Output =>
      accountId === undefined ? call(input) : call(input, accountId)
  return {
    capabilities: () => unwrap(api.capabilities()),
    listSpaces: () => collect((cursor) => as(api.spaces.list)({ cursor, limit: PAGE_LIMIT })),
    getSpace: (spaceId) => unwrap(as(api.spaces.get)({ spaceId })),
    updateSpace: (spaceId, patch) =>
      unwrap(as(api.spaces.update)({ spaceId, operationId: operationId(), ...patch })),
    listMembers: (spaceId) =>
      collect((cursor) => as(api.spaces.members)({ spaceId, cursor, limit: PAGE_LIMIT })),
    updateMember: (spaceId, accountId, patch) =>
      unwrap(
        as(api.spaces.updateMember)({ spaceId, accountId, operationId: operationId(), ...patch })
      ),
    listInvites: (spaceId) =>
      collect((cursor) => as(api.invitations.list)({ spaceId, cursor, limit: PAGE_LIMIT })),
    createInvite: (spaceId, input) =>
      unwrap(as(api.invitations.create)({ spaceId, operationId: operationId(), ...input })),
    revokeInvite: (inviteId, expectedVersion) =>
      unwrap(as(api.invitations.revoke)({ inviteId, expectedVersion, operationId: operationId() })),
    listIncomingInvites: () =>
      collect((cursor) => as(api.invitations.incoming)({ cursor, limit: PAGE_LIMIT })),
    previewInvite: (ref) => unwrap(as(api.invitations.preview)(ref)),
    acceptInvite: (inviteId, expectedVersion) =>
      unwrap(as(api.invitations.accept)({ inviteId, expectedVersion, operationId: operationId() })),
    listFiles: (spaceId) =>
      collect((cursor) => as(api.files.list)({ spaceId, cursor, limit: PAGE_LIMIT })),
    listRevisions: (spaceId, fileId) =>
      collect((cursor) => as(api.files.revisions)({ spaceId, fileId, cursor, limit: PAGE_LIMIT })),
    selectFile: () => unwrap(api.files.select()),
    publishVersion: async ({ spaceId, selection, fileId, baseRevisionId, name }) => {
      const upload = await unwrap(
        as(api.files.start)({
          spaceId,
          operationId: operationId(),
          fileId,
          baseRevisionId,
          name: fileId ? undefined : (name ?? selection.name),
          mediaType: selection.mediaType,
          sizeBytes: selection.sizeBytes,
          sha256: selection.sha256
        })
      )
      await unwrap(
        as(api.files.upload)({
          spaceId,
          uploadId: upload.uploadId,
          selectionHandle: selection.selectionHandle
        })
      )
      return commitResult(
        as(api.files.commit)({
          spaceId,
          uploadId: upload.uploadId,
          operationId: operationId(),
          baseRevisionId
        })
      )
    },
    resolveConflict: ({ spaceId, uploadId, resolution }) =>
      commitResult(
        as(api.files.commit)({
          spaceId,
          uploadId,
          operationId: operationId(),
          resolution: resolution.kind,
          ...(resolution.kind === 'rebase'
            ? { baseRevisionId: resolution.baseRevisionId }
            : { name: resolution.name })
        })
      ),
    openRevision: (input) => unwrap(as(api.files.open)(input)),
    downloadRevision: (input) => unwrap(as(api.files.download)(input)),
    downloadDraft: (input) => unwrap(as(api.files.downloadDraft)(input)),
    listDocuments: (spaceId) =>
      collect((cursor) => as(api.documents.list)({ spaceId, cursor, limit: PAGE_LIMIT })),
    listCachedDocuments: (spaceId) =>
      accountId === undefined
        ? Promise.resolve([])
        : api.documents.drafts.listCached({ spaceId, accountId }),
    documentPresence: async (target) =>
      (await unwrap(as(api.documents.listPresence)(target))).items,
    createDocument: (spaceId, title) =>
      unwrap(as(api.documents.create)({ spaceId, title, operationId: operationId() })),
    ensureConversation: (conversationId, kind) =>
      unwrap(
        as(kind === 'direct' ? api.spaces.ensureDirect : api.spaces.ensureGroup)({
          conversationId,
          operationId: operationId()
        })
      ),
    listActivity: (spaceId) =>
      collect((cursor) => as(api.activity.list)({ spaceId, cursor, limit: PAGE_LIMIT })),
    listBotOutputs: async (spaceId) => (await unwrap(as(api.botOutputs.list)({ spaceId }))).items,
    approveBotOutput: (proposalId) => unwrap(as(api.botOutputs.approve)({ proposalId })),
    declineBotOutput: (proposalId) => unwrap(as(api.botOutputs.decline)({ proposalId })),
    reviewBotOutput: (proposalId) => unwrap(as(api.botOutputs.review)({ proposalId })),
    onChanged: (listener) => api.onChanged(listener)
  }
}

/** Null when this build or host has no collaboration bridge (web client, older preload). */
export function sharedSpacesApiFromWindow(accountId?: string): SharedSpacesApi | null {
  const bridge = typeof window === 'undefined' ? undefined : window.api?.collaboration
  return bridge ? createSharedSpacesApi(bridge, accountId) : null
}
