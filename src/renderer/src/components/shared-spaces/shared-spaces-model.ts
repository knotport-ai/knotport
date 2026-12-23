// Shared with me view model over the collaboration wire (docs/knotport/collaboration-contract.md).
import type {
  CollaborationActivity,
  CollaborationCapabilities,
  CollaborationChange,
  CollaborationDocument,
  CollaborationFileRevision,
  SpaceFile,
  SpaceInvite,
  SpaceMember,
  SpaceSummary
} from '../../../../shared/conversations/collaboration-wire'
import type {
  CollaborationDocumentPresence,
  CollaborationDocumentTarget
} from '../../../../shared/conversations/collaboration-document-wire'
import type { BotOutputProposal } from '../../../../shared/conversations/collaboration-bot-output-wire'

export type {
  BotOutputProposal,
  CollaborationActivity,
  CollaborationCapabilities,
  CollaborationChange,
  CollaborationDocument,
  CollaborationFileRevision,
  SpaceFile,
  SpaceInvite,
  SpaceMember,
  SpaceSummary
}

export type SpaceRole = SpaceSummary['role']
export type SpaceInviteState = SpaceInvite['state']

/** A local file picked in main; the renderer never sees its path. */
export type SelectedLocalFile = {
  selectionHandle: string
  name: string
  sizeBytes: number
  sha256: string
  mediaType: string
}

export type PublishVersionInput = {
  spaceId: string
  selection: SelectedLocalFile
  /** Absent for a new file. */
  fileId?: string
  baseRevisionId?: string
  name?: string
}

export type PublishVersionResult =
  | { status: 'published'; file: SpaceFile }
  | {
      status: 'conflict'
      uploadId: string
      currentRevisionId: string | null
      expiresAt: string | null
    }

export type ConflictResolution =
  | { kind: 'rebase'; baseRevisionId: string }
  | { kind: 'fork'; name: string }

/** The operations Shared with me needs, mapped onto `window.api.collaboration` by one adapter. */
export type SharedSpacesApi = {
  capabilities: () => Promise<CollaborationCapabilities>
  listSpaces: () => Promise<SpaceSummary[]>
  getSpace: (spaceId: string) => Promise<SpaceSummary>
  updateSpace: (
    spaceId: string,
    patch: { expectedVersion: number; title?: string; archived?: boolean; listed?: boolean }
  ) => Promise<SpaceSummary>
  listMembers: (spaceId: string) => Promise<SpaceMember[]>
  updateMember: (
    spaceId: string,
    accountId: string,
    patch: { expectedVersion: number; role?: 'member' | 'guest'; state?: 'removed' | 'left' }
  ) => Promise<SpaceMember>
  listInvites: (spaceId: string) => Promise<SpaceInvite[]>
  createInvite: (
    spaceId: string,
    input: { recipientAccountId: string; role: 'member' | 'guest'; expiresAt: string }
  ) => Promise<SpaceInvite>
  revokeInvite: (inviteId: string, expectedVersion: number) => Promise<SpaceInvite>
  listIncomingInvites: () => Promise<SpaceInvite[]>
  previewInvite: (ref: { token: string } | { inviteId: string }) => Promise<SpaceInvite>
  acceptInvite: (inviteId: string, expectedVersion: number) => Promise<SpaceSummary>
  listFiles: (spaceId: string) => Promise<SpaceFile[]>
  listRevisions: (spaceId: string, fileId: string) => Promise<CollaborationFileRevision[]>
  selectFile: () => Promise<SelectedLocalFile | null>
  publishVersion: (input: PublishVersionInput) => Promise<PublishVersionResult>
  resolveConflict: (input: {
    spaceId: string
    uploadId: string
    resolution: ConflictResolution
  }) => Promise<PublishVersionResult>
  /** Opens a safe type with the default app; anything else is offered as Save as instead. */
  openRevision: (input: {
    spaceId: string
    fileId: string
    revisionId: string
  }) => Promise<{ opened: boolean; saved: boolean }>
  downloadRevision: (input: {
    spaceId: string
    fileId: string
    revisionId: string
  }) => Promise<{ saved: boolean }>
  downloadDraft: (input: { spaceId: string; uploadId: string }) => Promise<{ saved: boolean }>
  listDocuments: (spaceId: string) => Promise<CollaborationDocument[]>
  /** Docs with a copy this account may still read on this device, for when the server is away. */
  listCachedDocuments: (spaceId: string) => Promise<CollaborationDocument[]>
  createDocument: (spaceId: string, title: string) => Promise<CollaborationDocument>
  documentPresence: (
    target: CollaborationDocumentTarget
  ) => Promise<CollaborationDocumentPresence[]>
  /** Creates the group's or chat's backing row once; later calls return the same one. */
  ensureConversation: (conversationId: string, kind: 'group' | 'direct') => Promise<SpaceSummary>
  listActivity: (spaceId: string) => Promise<CollaborationActivity[]>
  /** Outputs this host's bots proposed for the space; only the bot owner's host has any. */
  listBotOutputs: (spaceId: string) => Promise<BotOutputProposal[]>
  approveBotOutput: (proposalId: string) => Promise<BotOutputProposal>
  declineBotOutput: (proposalId: string) => Promise<BotOutputProposal>
  reviewBotOutput: (proposalId: string) => Promise<{ opened: boolean; saved: boolean }>
  onChanged: (listener: (change: CollaborationChange) => void) => () => void
}

export function canPublishFiles(space: SpaceSummary): boolean {
  return !space.archivedAt && space.permissions.publish
}

export function canManageMembers(space: SpaceSummary): boolean {
  return !space.archivedAt && space.kind === 'group' && space.permissions.manage
}

export function effectiveInviteState(
  invite: Pick<SpaceInvite, 'state' | 'expiresAt'>
): SpaceInviteState {
  if (invite.state === 'pending' && Date.parse(invite.expiresAt) <= Date.now()) {
    return 'expired'
  }
  return invite.state
}

export function inviteIsOpen(invite: Pick<SpaceInvite, 'state' | 'expiresAt'>): boolean {
  return effectiveInviteState(invite) === 'pending'
}

export function memberName(
  members: readonly SpaceMember[],
  accountId: string | null | undefined,
  fallback: string
): string {
  if (!accountId) {
    return fallback
  }
  return members.find((member) => member.accountId === accountId)?.displayName?.trim() || fallback
}

/** "QA checklist.pdf" → "QA checklist (2).pdf", for a fork that must not collide. */
export function forkName(name: string, suffix: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)} (${suffix})${name.slice(dot)}` : `${name} (${suffix})`
}

export const MAX_INVITE_DAYS = 7
export const MAX_REVISION_BYTES = 25 * 1024 * 1024
