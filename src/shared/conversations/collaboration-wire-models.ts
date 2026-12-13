import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const COLLABORATION_REQUEST_CHANNEL = 'collaboration:request'
export const COLLABORATION_CHANGED_CHANNEL = 'collaboration:changed'
export const COLLABORATION_TRANSFER_PROGRESS_CHANNEL = 'collaboration:transfer-progress'

export type CollaborationTransferProgress = {
  transferId: string
  direction: 'upload' | 'download'
  transferredBytes: number
  totalBytes: number | null
}

export const CollaborationCollection = lazyZodSchema(() =>
  z.enum(['spaces', 'invitations', 'files', 'documents', 'shares', 'activity', 'botOutputs'])
)
export const CollaborationChanged = lazyZodSchema(() =>
  z.object({
    accountId: z.string().nullable(),
    generation: z.number().int().nonnegative(),
    collections: z.array(CollaborationCollection)
  })
)
export type CollaborationChange = z.infer<typeof CollaborationChanged>

export const Id = lazyZodSchema(() => z.uuid())
export const Account = lazyZodSchema(() => z.string().min(1).max(128))
export const Target = lazyZodSchema(() => z.string().min(1).max(128))
export const Time = lazyZodSchema(() => z.iso.datetime({ offset: true }))
export const Version = lazyZodSchema(() => z.number().int().positive())
export const Sequence = lazyZodSchema(() => z.string().regex(/^(0|[1-9][0-9]{0,18})$/))
export const State = lazyZodSchema(() =>
  z.enum(['pending', 'accepted', 'declined', 'revoked', 'expired'])
)
export const Role = lazyZodSchema(() => z.enum(['owner', 'member', 'guest']))
export const AccessRole = lazyZodSchema(() => z.enum(['member', 'guest']))
export const DocRole = lazyZodSchema(() => z.enum(['viewer', 'commenter', 'editor']))
export const ShareScope = lazyZodSchema(() =>
  z.enum(['view', 'edit_files', 'run_bot', 'publish_output'])
)
export const TargetKind = lazyZodSchema(() => z.enum(['bot', 'workspace', 'artifact']))
export const Title = lazyZodSchema(() => z.string().trim().min(1).max(80))
export const Description = lazyZodSchema(() => z.string().trim().max(500))
export const FileName = lazyZodSchema(() => z.string().trim().min(1).max(255))
export const Digest = lazyZodSchema(() => z.string().regex(/^[a-f0-9]{64}$/))
export const BotAttribution = lazyZodSchema(() =>
  z.strictObject({ kind: z.literal('bot'), botId: Target })
)
export const Actor = lazyZodSchema(() =>
  z.object({
    kind: z.enum(['person', 'bot', 'system']),
    id: Target,
    displayName: z.string().nullable().optional()
  })
)
export const Permissions = lazyZodSchema(() =>
  z.object({
    view: z.boolean(),
    comment: z.boolean(),
    edit: z.boolean(),
    publish: z.boolean(),
    run: z.boolean(),
    manage: z.boolean()
  })
)

export const CollaborationCapabilitiesWire = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    spaces: z.boolean(),
    files: z.boolean(),
    documents: z.boolean(),
    shares: z.boolean(),
    activity: z.boolean()
  })
)
export const SpaceSummaryWire = lazyZodSchema(() =>
  z.object({
    spaceId: Id,
    conversationId: Id,
    groupId: Id.nullable(),
    kind: z.enum(['group', 'direct']),
    listed: z.boolean(),
    title: z.string(),
    description: z.string().nullable(),
    role: Role,
    permissions: Permissions,
    version: Version,
    archivedAt: Time.nullable(),
    updatedAt: Time
  })
)
export const SpaceMemberWire = lazyZodSchema(() =>
  z.object({
    accountId: Account,
    displayName: z.string().nullable(),
    role: Role,
    state: z.enum(['active', 'left', 'removed']),
    joinedAt: Time,
    version: Version
  })
)
export const SpaceInviteWire = lazyZodSchema(() =>
  z.object({
    inviteId: Id,
    spaceId: Id,
    title: z.string(),
    inviter: Actor,
    recipientAccountId: Account,
    role: AccessRole,
    state: State,
    expiresAt: Time,
    version: Version,
    sharesHistory: z.boolean(),
    link: z.string().optional()
  })
)
export const FileRevisionWire = lazyZodSchema(() =>
  z.object({
    revisionId: Id,
    number: Version,
    baseRevisionId: Id.nullable(),
    sha256: Digest,
    sizeBytes: z.number().int().nonnegative(),
    createdAt: Time,
    createdBy: Actor,
    approvedBy: Account.nullable().optional()
  })
)
export const SpaceFileWire = lazyZodSchema(() =>
  z.object({
    fileId: Id,
    name: z.string(),
    mediaType: z.string(),
    latestRevision: FileRevisionWire,
    updatedAt: Time
  })
)
export const UploadWire = lazyZodSchema(() => z.object({ uploadId: Id, expiresAt: Time }))
export const SelectionWire = lazyZodSchema(() =>
  z.object({
    selectionHandle: Id,
    name: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    sha256: Digest,
    mediaType: z.string().min(1).max(128)
  })
)
export const DocumentWire = lazyZodSchema(() =>
  z.object({
    documentId: Id,
    title: z.string(),
    audience: z.enum(['space', 'restricted']),
    format: z.literal('markdown-v1'),
    encryption: z.literal('hosted-v1'),
    version: Version,
    permissions: Permissions
  })
)
export const UpdateBytes = lazyZodSchema(() => z.base64url().max(5_600_000))
export const DocumentUpdate = lazyZodSchema(() =>
  z.object({ updateId: Id, update: UpdateBytes, sequence: Sequence, actorAccountId: Account })
)
export const DocumentSync = lazyZodSchema(() =>
  z.object({
    snapshot: z.object({ sequence: Sequence, update: UpdateBytes }).nullable().optional(),
    updates: z.array(DocumentUpdate),
    nextSequence: Sequence,
    hasMore: z.boolean()
  })
)
export const DocumentAppend = lazyZodSchema(() =>
  z.object({
    accepted: z.array(z.object({ updateId: Id, sequence: Sequence })),
    latestSequence: Sequence
  })
)
export const DocumentRevision = lazyZodSchema(() =>
  z.object({
    revisionId: Id,
    sequence: Sequence,
    createdAt: Time,
    createdBy: Actor,
    restoredFromRevisionId: Id.nullable().optional()
  })
)
export const DocumentComment = lazyZodSchema(() =>
  z.object({
    commentId: Id,
    createdBy: Actor,
    body: z.string(),
    anchor: z.string().optional(),
    createdAt: Time
  })
)
export const CollaborationShareWire = lazyZodSchema(() =>
  z.object({
    shareId: Id,
    spaceId: Id.nullable(),
    targetKind: TargetKind,
    targetId: Target,
    targetLabel: z.string(),
    issuer: Actor,
    recipientAccountId: Account,
    recipientDisplayName: z.string().nullable(),
    scopes: z.array(ShareScope),
    effectiveScopes: z.array(ShareScope),
    state: State,
    expiresAt: Time,
    version: Version,
    hostRequired: z.boolean(),
    hostOnline: z.boolean().nullable(),
    ownerApprovalRequired: z.boolean()
  })
)
const PublishedOutput = lazyZodSchema(() =>
  z.object({ spaceId: Id, fileId: Id, revisionId: Id, name: FileName })
)
export const ShareReceipt = lazyZodSchema(() =>
  z.object({
    eventId: Id,
    type: z.enum(['offered', 'accepted', 'declined', 'revoked', 'expired', 'output_published']),
    occurredAt: Time,
    actor: Actor,
    result: PublishedOutput.nullable()
  })
)
export const CollaborationActivityWire = lazyZodSchema(() =>
  z.object({
    eventId: Id,
    type: z.string(),
    occurredAt: Time,
    actor: Actor,
    spaceId: Id.nullish(),
    target: z.object({ kind: z.string(), id: Target }),
    version: Version.nullish(),
    status: z.string().nullish(),
    result: PublishedOutput.nullish()
  })
)

export type CollaborationCapabilities = z.infer<typeof CollaborationCapabilitiesWire>
export type SpaceSummary = z.infer<typeof SpaceSummaryWire>
export type SpaceMember = z.infer<typeof SpaceMemberWire>
export type SpaceInvite = z.infer<typeof SpaceInviteWire>
export type SpaceFile = z.infer<typeof SpaceFileWire>
export type CollaborationFileRevision = z.infer<typeof FileRevisionWire>
export type CollaborationDocument = z.infer<typeof DocumentWire>
export type CollaborationShare = z.infer<typeof CollaborationShareWire>
export type CollaborationShareScope = z.infer<typeof ShareScope>
export type CollaborationShareReceipt = z.infer<typeof ShareReceipt>
export type CollaborationActivity = z.infer<typeof CollaborationActivityWire>

const ConflictDetails = lazyZodSchema(() =>
  z.object({
    uploadId: Id.optional(),
    currentRevisionId: Id.nullable().optional(),
    expiresAt: Time.optional()
  })
)
export { ConflictDetails as CollaborationConflictDetailsWire }

export type CollaborationError = {
  code: string
  status: number
  details?: z.infer<typeof ConflictDetails>
}
export type CollaborationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: CollaborationError }
