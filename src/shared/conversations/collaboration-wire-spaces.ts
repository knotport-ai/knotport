import * as z from 'zod'
import {
  AccessRole,
  Account,
  BotAttribution,
  CollaborationCapabilitiesWire,
  Description,
  Digest,
  FileName,
  FileRevisionWire,
  Id,
  SelectionWire,
  SpaceFileWire,
  SpaceInviteWire,
  SpaceMemberWire,
  SpaceSummaryWire,
  Time,
  Title,
  UploadWire
} from './collaboration-wire-models'
import { collaborationRouteScope, http, local, page } from './collaboration-wire-route'
export function collaborationSpaceRoutes() {
  const { pagination, space, operation, versioned, spaces } = collaborationRouteScope()
  const file = { ...space, fileId: Id }
  const upload = { ...space, uploadId: Id }

  const invite = { inviteId: Id }
  const empty = z.strictObject({})
  const files = `${spaces}/files`
  const uploads = `${files}/uploads`

  return {
    capabilities: http(empty, CollaborationCapabilitiesWire, 'GET', '/capabilities'),
    'spaces.list': http(z.strictObject(pagination), page(SpaceSummaryWire), 'GET', '/spaces'),
    'spaces.get': http(z.strictObject(space), SpaceSummaryWire, 'GET', spaces),
    'spaces.create': http(
      z.strictObject({
        ...operation,
        title: Title,
        description: Description.optional(),
        groupId: Id.optional(),
        shareHistory: z.boolean().optional()
      }),
      SpaceSummaryWire,
      'POST',
      '/spaces'
    ),
    'spaces.ensureDirect': http(
      z.strictObject({ ...operation, conversationId: Id }),
      SpaceSummaryWire,
      'POST',
      '/spaces/from-direct/:conversationId'
    ),
    'spaces.ensureGroup': http(
      z.strictObject({ ...operation, conversationId: Id }),
      SpaceSummaryWire,
      'POST',
      '/spaces/from-group/:conversationId'
    ),
    'spaces.update': http(
      z.strictObject({
        ...space,
        ...versioned,
        title: Title.optional(),
        description: Description.optional(),
        archived: z.boolean().optional(),
        listed: z.boolean().optional()
      }),
      SpaceSummaryWire,
      'PATCH',
      spaces
    ),
    'spaces.members': http(
      z.strictObject({ ...space, ...pagination }),
      page(SpaceMemberWire),
      'GET',
      `${spaces}/members`
    ),
    'spaces.updateMember': http(
      z.strictObject({
        ...space,
        ...versioned,
        accountId: Account,
        role: AccessRole.optional(),
        state: z.enum(['left', 'removed']).optional()
      }),
      SpaceMemberWire,
      'PATCH',
      `${spaces}/members/:accountId`
    ),
    'invitations.list': http(
      z.strictObject({ ...space, ...pagination }),
      page(SpaceInviteWire),
      'GET',
      `${spaces}/invites`
    ),
    'invitations.incoming': http(
      z.strictObject(pagination),
      page(SpaceInviteWire),
      'GET',
      '/space-invites'
    ),
    'invitations.create': http(
      z.strictObject({
        ...space,
        ...operation,
        recipientAccountId: Account,
        role: AccessRole,
        expiresAt: Time.optional()
      }),
      SpaceInviteWire,
      'POST',
      `${spaces}/invites`
    ),
    'invitations.preview': http(
      z.strictObject({ inviteId: Id.optional(), token: z.string().min(1).max(512).optional() }),
      SpaceInviteWire,
      'POST',
      '/space-invites/preview'
    ),
    'invitations.accept': http(
      z.strictObject({ ...invite, ...versioned }),
      SpaceSummaryWire,
      'POST',
      '/space-invites/:inviteId/accept'
    ),
    'invitations.revoke': http(
      z.strictObject({ ...invite, ...versioned }),
      SpaceInviteWire,
      'POST',
      '/space-invites/:inviteId/revoke'
    ),
    'files.list': http(
      z.strictObject({ ...space, ...pagination }),
      page(SpaceFileWire),
      'GET',
      files
    ),
    'files.revisions': http(
      z.strictObject({ ...file, ...pagination }),
      page(FileRevisionWire),
      'GET',
      `${files}/:fileId/revisions`
    ),
    'files.start': http(
      z.strictObject({
        ...space,
        ...operation,
        fileId: Id.optional(),
        baseRevisionId: Id.optional(),
        name: FileName.optional(),
        mediaType: z.string().min(1).max(128),
        sizeBytes: z
          .number()
          .int()
          .min(0)
          .max(25 * 1024 * 1024),
        sha256: Digest,
        onBehalfOf: BotAttribution.optional()
      }),
      UploadWire,
      'POST',
      uploads
    ),
    'files.commit': http(
      z.strictObject({
        ...upload,
        ...operation,
        baseRevisionId: Id.optional(),
        resolution: z.enum(['rebase', 'fork']).optional(),
        name: FileName.optional(),
        onBehalfOf: BotAttribution.optional()
      }),
      SpaceFileWire,
      'POST',
      `${uploads}/:uploadId/commit`
    ),
    'files.select': local(empty, SelectionWire.nullable()),
    'files.stagePath': local(
      z.strictObject({ filePath: z.string().min(1).max(4096) }),
      SelectionWire
    ),
    'files.stageBytes': local(
      z.strictObject({
        name: FileName,
        dataBase64: z.string().max(35_000_000)
      }),
      SelectionWire
    ),
    'files.upload': local(
      z.strictObject({ ...upload, selectionHandle: Id }),
      z.object({ uploaded: z.boolean() })
    ),
    'files.download': local(
      z.strictObject({ ...file, revisionId: Id, name: FileName.optional() }),
      z.object({ saved: z.boolean() })
    ),
    'files.downloadDraft': local(z.strictObject(upload), z.object({ saved: z.boolean() })),
    'files.preview': local(
      z.strictObject({ ...file, revisionId: Id }),
      z.object({ filePath: z.string() })
    ),
    'files.copy': local(
      z.strictObject({ ...file, revisionId: Id, as: z.enum(['image', 'file']) }),
      z.object({ copied: z.enum(['image', 'file']) })
    ),
    'files.open': local(
      z.strictObject({ ...file, revisionId: Id }),
      z.object({ opened: z.boolean(), saved: z.boolean() })
    )
  }
}
