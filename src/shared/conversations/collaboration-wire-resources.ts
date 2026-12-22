import * as z from 'zod'
import { ScopedWorkspaceRequest, ScopedWorkspaceResult } from './collaboration-workspace-wire'
import {
  Account,
  CollaborationActivityWire,
  CollaborationShareWire,
  Id,
  ShareReceipt,
  ShareScope,
  Target,
  TargetKind,
  Time
} from './collaboration-wire-models'
import { collaborationRouteScope, http, local, page } from './collaboration-wire-route'
export function collaborationResourceRoutes() {
  const { pagination, operation, versioned } = collaborationRouteScope()
  const share = { shareId: Id }

  return {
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
