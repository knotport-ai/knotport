import * as z from 'zod'
import { Account as AccountIdSchema, DocRole as role } from './collaboration-wire-models'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { collaborationRouteScope, http } from './collaboration-wire-route'

export const DOCUMENT_UPDATE_BYTES = 64 * 1024
export const DOCUMENT_PUSH_BYTES = 256 * 1024
export const DOCUMENT_PUSH_UPDATES = 16
export const DOCUMENT_SNAPSHOT_BYTES = 4 * 1024 * 1024

export const uuid = lazyZodSchema(() => z.uuid())
const timestamp = lazyZodSchema(() => z.iso.datetime({ offset: true }))
const title = lazyZodSchema(() => z.string().trim().min(1).max(120))
export const sequence = lazyZodSchema(() => z.string().regex(/^(0|[1-9][0-9]{0,18})$/))
export const binary = (bytes: number) =>
  z
    .string()
    .max(Math.ceil((bytes * 4) / 3))
    .base64url()
const cursor = lazyZodSchema(() => z.string().min(1).max(2048))
const audience = lazyZodSchema(() => z.enum(['space', 'restricted']))
const aclEntry = lazyZodSchema(() => z.object({ accountId: AccountIdSchema, role }))
export const documentTarget = lazyZodSchema(() => z.object({ spaceId: uuid, documentId: uuid }))
const pageTarget = lazyZodSchema(() =>
  z.object({
    cursor: cursor.optional(),
    limit: z.number().int().min(1).max(100).optional()
  })
)
const operation = lazyZodSchema(() => z.object({ operationId: uuid }))
const anchor = lazyZodSchema(() => z.object({ start: binary(192), end: binary(192) }))
const presenceEntry = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    sessionId: uuid,
    displayName: z.string().nullable(),
    cursor: anchor.nullable(),
    expiresAt: timestamp
  })
)

export const documentSummarySchema = lazyZodSchema(() =>
  documentTarget.extend({
    title,
    version: z.number().int().positive(),
    latestSequence: sequence,
    audience,
    format: z.literal('markdown-v1'),
    encryption: z.literal('hosted-v1'),
    createdBy: AccountIdSchema.nullable(),
    updatedAt: timestamp,
    permissions: z.object({ role, manage: z.boolean(), write: z.boolean(), comment: z.boolean() }),
    acl: z.array(aclEntry).optional()
  })
)

export const pendingUpdate = lazyZodSchema(() =>
  z.object({ updateId: uuid, update: binary(DOCUMENT_UPDATE_BYTES) })
)
const sequenceReceipt = lazyZodSchema(() => z.object({ updateId: uuid, sequence }))
const replicaUpdate = lazyZodSchema(() =>
  pendingUpdate.extend({ sequence, actorAccountId: AccountIdSchema.nullable() })
)
const snapshot = lazyZodSchema(() =>
  z.object({ update: binary(DOCUMENT_SNAPSHOT_BYTES), sequence })
)

const comment = lazyZodSchema(() =>
  z.object({
    commentId: uuid,
    authorAccountId: AccountIdSchema.nullable(),
    authorDisplayName: z.string().nullable(),
    body: z.string(),
    anchor: anchor.nullable(),
    createdAt: timestamp
  })
)

const revision = lazyZodSchema(() =>
  z.object({
    revisionId: uuid,
    name: title,
    sequence,
    createdBy: AccountIdSchema.nullable(),
    createdByDisplayName: z.string().nullable(),
    restoredFromRevisionId: uuid.nullable(),
    createdAt: timestamp
  })
)

const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: cursor.nullable() })

export const collaborationDocumentOperations = {
  list: {
    input: lazyZodSchema(() => pageTarget.extend({ spaceId: uuid })),
    output: lazyZodSchema(() => page(documentSummarySchema))
  },
  create: {
    input: lazyZodSchema(() =>
      operation.extend({ spaceId: uuid, title, audience: audience.optional() })
    ),
    output: documentSummarySchema
  },
  get: { input: documentTarget, output: documentSummarySchema },
  update: {
    input: lazyZodSchema(() =>
      documentTarget.extend({
        operationId: uuid,
        expectedVersion: z.number().int().positive(),
        title: title.optional(),
        audience: audience.optional(),
        acl: z.array(aclEntry).max(100).optional()
      })
    ),
    output: documentSummarySchema
  },
  pull: {
    input: lazyZodSchema(() => documentTarget.extend({ after: sequence })),
    output: lazyZodSchema(() =>
      z.object({
        snapshot: snapshot.nullable().optional(),
        updates: z.array(replicaUpdate),
        nextSequence: sequence,
        hasMore: z.boolean()
      })
    )
  },
  push: {
    input: lazyZodSchema(() =>
      documentTarget.extend({
        operationId: uuid,
        updates: z.array(pendingUpdate).min(1).max(DOCUMENT_PUSH_UPDATES)
      })
    ),
    output: lazyZodSchema(() =>
      z.object({ accepted: z.array(sequenceReceipt), latestSequence: sequence })
    )
  },
  comments: {
    input: lazyZodSchema(() => documentTarget.extend(pageTarget.shape)),
    output: lazyZodSchema(() => page(comment))
  },
  addComment: {
    input: lazyZodSchema(() =>
      documentTarget.extend({
        operationId: uuid,
        body: z.string().trim().min(1).max(4000),
        anchor: anchor.optional()
      })
    ),
    output: comment
  },
  revisions: {
    input: lazyZodSchema(() => documentTarget.extend(pageTarget.shape)),
    output: lazyZodSchema(() => page(revision))
  },
  getRevision: {
    input: lazyZodSchema(() => documentTarget.extend({ revisionId: uuid })),
    output: lazyZodSchema(() =>
      revision.extend({ markdown: z.string().max(DOCUMENT_SNAPSHOT_BYTES) })
    )
  },
  createRevision: {
    input: lazyZodSchema(() =>
      documentTarget.extend({
        operationId: uuid,
        name: title,
        expectedLatestSequence: sequence
      })
    ),
    output: revision
  },
  restore: {
    input: lazyZodSchema(() =>
      documentTarget.extend({
        operationId: uuid,
        revisionId: uuid,
        name: title.optional(),
        expectedSequence: sequence
      })
    ),
    output: revision
  },
  listPresence: {
    input: documentTarget,
    output: lazyZodSchema(() => z.object({ items: z.array(presenceEntry) }))
  },
  publishPresence: {
    input: lazyZodSchema(() =>
      documentTarget.extend({
        operationId: uuid,
        sessionId: uuid,
        cursor: anchor.nullable(),
        active: z.boolean()
      })
    ),
    output: lazyZodSchema(() => z.object({ items: z.array(presenceEntry) }))
  }
} as const

export function collaborationDocumentRoutes() {
  const { spaces } = collaborationRouteScope()
  const documents = `${spaces}/documents`
  const doc = `${documents}/:documentId`
  const ops = collaborationDocumentOperations
  return {
    'documents.list': http(ops.list.input, ops.list.output, 'GET', documents),
    'documents.create': http(ops.create.input, ops.create.output, 'POST', documents),
    'documents.get': http(ops.get.input, ops.get.output, 'GET', doc),
    'documents.update': http(ops.update.input, ops.update.output, 'PATCH', doc),
    'documents.pull': http(ops.pull.input, ops.pull.output, 'GET', `${doc}/sync`),
    'documents.push': http(ops.push.input, ops.push.output, 'POST', `${doc}/sync`),
    'documents.comments': http(ops.comments.input, ops.comments.output, 'GET', `${doc}/comments`),
    'documents.addComment': http(
      ops.addComment.input,
      ops.addComment.output,
      'POST',
      `${doc}/comments`
    ),
    'documents.revisions': http(
      ops.revisions.input,
      ops.revisions.output,
      'GET',
      `${doc}/revisions`
    ),
    'documents.getRevision': http(
      ops.getRevision.input,
      ops.getRevision.output,
      'GET',
      `${doc}/revisions/:revisionId`
    ),
    'documents.createRevision': http(
      ops.createRevision.input,
      ops.createRevision.output,
      'POST',
      `${doc}/revisions`
    ),
    'documents.restore': http(
      ops.restore.input,
      ops.restore.output,
      'POST',
      `${doc}/revisions/:revisionId/restore`
    ),
    'documents.listPresence': http(
      ops.listPresence.input,
      ops.listPresence.output,
      'GET',
      `${doc}/presence`
    ),
    'documents.publishPresence': http(
      ops.publishPresence.input,
      ops.publishPresence.output,
      'PUT',
      `${doc}/presence`
    )
  }
}

export type CollaborationDocumentOperation = keyof typeof collaborationDocumentOperations
type DocumentOperations = typeof collaborationDocumentOperations
export type CollaborationDocumentInput<K extends CollaborationDocumentOperation> = z.input<
  DocumentOperations[K]['input']
>
export type CollaborationDocumentOutput<K extends CollaborationDocumentOperation> = z.output<
  DocumentOperations[K]['output']
>
export type CollaborationDocumentApi = {
  [K in CollaborationDocumentOperation]: (
    input: CollaborationDocumentInput<K>
  ) => Promise<CollaborationDocumentResult<CollaborationDocumentOutput<K>>>
}

export type CollaborationDocumentResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: string; status: number } }

export type CollaborationDocument = z.output<typeof documentSummarySchema>
export type CollaborationDocumentRole = z.output<typeof role>
export type CollaborationDocumentAnchor = z.output<typeof anchor>
export type CollaborationDocumentPresence = z.output<typeof presenceEntry>
export type CollaborationDocumentComment = z.output<typeof comment>
export type CollaborationDocumentRevision = z.output<typeof revision>
export type CollaborationDocumentUpdate = z.output<typeof pendingUpdate>
export type CollaborationDocumentTarget = z.output<typeof documentTarget>
