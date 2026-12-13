import * as z from 'zod'
import { ScopedWorkspaceRequest, ScopedWorkspaceResult } from './collaboration-workspace-wire'
import {
  Account,
  CollaborationActivityWire,
  CollaborationShareWire,
  DocRole,
  DocumentAppend,
  DocumentComment,
  DocumentRevision,
  DocumentSync,
  DocumentWire,
  Id,
  Sequence,
  ShareReceipt,
  ShareScope,
  Target,
  TargetKind,
  Time,
  Title
} from './collaboration-wire-models'
import { collaborationRouteScope, http, local, page } from './collaboration-wire-route'
export function collaborationResourceRoutes() {
  const { pagination, space, operation, versioned, spaces } = collaborationRouteScope()
  const doc = { ...space, documentId: Id }
  const share = { shareId: Id }
  const docs = `${spaces}/documents`
  const document = `${docs}/:documentId`

  return {
    'documents.list': http(
      z.strictObject({ ...space, ...pagination }),
      page(DocumentWire),
      'GET',
      docs
    ),
    'documents.create': http(
      z.strictObject({
        ...space,
        ...operation,
        title: Title,
        audience: z.enum(['space', 'restricted']).optional()
      }),
      DocumentWire,
      'POST',
      docs
    ),
    'documents.get': http(z.strictObject(doc), DocumentWire, 'GET', document),
    'documents.update': http(
      z.strictObject({
        ...doc,
        ...versioned,
        title: Title.optional(),
        audience: z.enum(['space', 'restricted']).optional(),
        acl: z
          .array(z.strictObject({ accountId: Account, role: DocRole }))
          .max(100)
          .optional()
      }),
      DocumentWire,
      'PATCH',
      document
    ),
    'documents.pull': http(
      z.strictObject({ ...doc, after: Sequence.optional() }),
      DocumentSync,
      'GET',
      `${document}/sync`
    ),
    'documents.push': http(
      z.strictObject({
        ...doc,
        ...operation,
        updates: z
          .array(z.strictObject({ updateId: Id, update: z.base64url().max(87_384) }))
          .min(1)
          .max(16)
      }),
      DocumentAppend,
      'POST',
      `${document}/sync`
    ),
    'documents.comments': http(
      z.strictObject({ ...doc, ...pagination }),
      page(DocumentComment),
      'GET',
      `${document}/comments`
    ),
    'documents.addComment': http(
      z.strictObject({
        ...doc,
        ...operation,
        body: z.string().trim().min(1).max(4000),
        anchor: z.string().max(1024).optional()
      }),
      DocumentComment,
      'POST',
      `${document}/comments`
    ),
    'documents.revisions': http(
      z.strictObject({ ...doc, ...pagination }),
      page(DocumentRevision),
      'GET',
      `${document}/revisions`
    ),
    'documents.restore': http(
      z.strictObject({ ...doc, ...operation, revisionId: Id, expectedSequence: Sequence }),
      DocumentRevision,
      'POST',
      `${document}/revisions/:revisionId/restore`
    ),
    'shares.list': http(
      z.strictObject({ ...pagination, direction: z.enum(['incoming', 'outgoing']).optional() }),
      page(CollaborationShareWire),
      'GET',
      '/shares'
    ),
    'shares.get': http(z.strictObject(share), CollaborationShareWire, 'GET', '/shares/:shareId'),
    'shares.create': http(
      z.strictObject({
        ...operation,
        targetKind: TargetKind,
        targetId: Target,
        recipientAccountId: Account,
        spaceId: Id.optional(),
        scopes: z.array(ShareScope).min(1).max(4),
        expiresAt: Time
      }),
      CollaborationShareWire,
      'POST',
      '/shares'
    ),
    'shares.prepareWorkspace': local(
      z.strictObject({ workspaceId: z.string().min(1).max(4096) }),
      z.object({ targetId: Id })
    ),
    'shares.workspace': local(
      z.strictObject({ ...share, request: ScopedWorkspaceRequest }),
      ScopedWorkspaceResult
    ),
    'shares.accept': http(
      z.strictObject({ ...share, ...versioned }),
      CollaborationShareWire,
      'POST',
      '/shares/:shareId/accept'
    ),
    'shares.decline': http(
      z.strictObject({ ...share, ...versioned }),
      CollaborationShareWire,
      'POST',
      '/shares/:shareId/decline'
    ),
    'shares.revoke': http(
      z.strictObject({ ...share, ...versioned }),
      CollaborationShareWire,
      'POST',
      '/shares/:shareId/revoke'
    ),
    'shares.receipts': http(
      z.strictObject({ ...share, ...pagination }),
      page(ShareReceipt),
      'GET',
      '/shares/:shareId/receipts'
    ),
    'activity.list': http(
      z.strictObject({ ...pagination, spaceId: Id.optional(), outputOnly: z.boolean().optional() }),
      page(CollaborationActivityWire),
      'GET',
      '/activity'
    )
  }
}
