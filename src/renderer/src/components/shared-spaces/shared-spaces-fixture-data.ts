// Synthetic groups, people and files for the Shared with me fixtures; no real accounts.
import type {
  CollaborationActivity,
  CollaborationFileRevision,
  SharedSpacesApi,
  SpaceFile,
  SpaceInvite,
  SpaceMember,
  SpaceSummary
} from './shared-spaces-model'

const NOW = Date.now()
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
const daysFromNow = (days: number): string => new Date(NOW + days * 86_400_000).toISOString()
export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const ALL = { view: true, comment: true, edit: true, publish: true, run: true, manage: true }

export const SPACES: SpaceSummary[] = [
  {
    spaceId: id(1),
    conversationId: id(1),
    groupId: id(1),
    kind: 'group',
    listed: true,
    title: 'Release review',
    description: 'Desktop preview release checks',
    role: 'owner',
    permissions: ALL,
    version: 4,
    archivedAt: null,
    updatedAt: minutesAgo(3)
  },
  {
    spaceId: id(2),
    conversationId: id(2),
    groupId: id(2),
    kind: 'group',
    listed: true,
    title: 'Launch planning',
    description: null,
    role: 'member',
    permissions: { ...ALL, manage: false },
    version: 2,
    archivedAt: null,
    updatedAt: minutesAgo(90)
  },
  {
    spaceId: id(3),
    conversationId: id(3),
    groupId: null,
    kind: 'direct',
    listed: true,
    title: 'Sample pricing notes',
    description: null,
    role: 'member',
    permissions: { ...ALL, manage: false },
    version: 1,
    archivedAt: null,
    updatedAt: minutesAgo(600)
  }
]

const member = (n: number, name: string, role: SpaceMember['role']): SpaceMember => ({
  accountId: `acct_test_${n}`,
  displayName: name,
  role,
  state: 'active',
  joinedAt: minutesAgo(2000),
  version: 1
})

export const MEMBERS = [
  member(1, 'Test Nora', 'member'),
  member(2, 'Test Eli', 'member'),
  member(3, 'Test Jo', 'owner')
]

const person = (n: number, name: string) => ({
  kind: 'person' as const,
  id: `acct_test_${n}`,
  displayName: name
})

function revision(
  n: number,
  number: number,
  createdBy: CollaborationFileRevision['createdBy'],
  minutes: number,
  approvedBy: string | null = null
): CollaborationFileRevision {
  return {
    revisionId: id(100 + n),
    number,
    baseRevisionId: null,
    sha256: 'a'.repeat(64),
    sizeBytes: 48_000 + n * 1200,
    createdAt: minutesAgo(minutes),
    createdBy,
    approvedBy
  }
}

export const FILES: SpaceFile[] = [
  {
    fileId: id(11),
    name: 'QA checklist.pdf',
    mediaType: 'application/pdf',
    latestRevision: revision(1, 3, person(1, 'Test Nora'), 18),
    updatedAt: minutesAgo(18)
  },
  {
    fileId: id(12),
    name: 'Desktop smoke report.md',
    mediaType: 'text/markdown',
    latestRevision: revision(
      2,
      1,
      { kind: 'bot', id: 'bot_build', displayName: 'Build assistant' },
      3,
      'acct_test_1'
    ),
    updatedAt: minutesAgo(3)
  },
  {
    fileId: id(13),
    name: 'Release notes draft.md',
    mediaType: 'text/markdown',
    latestRevision: revision(3, 2, person(2, 'Test Eli'), 1300),
    updatedAt: minutesAgo(1300)
  }
]

export const ACTIVITY: CollaborationActivity[] = [
  {
    eventId: id(201),
    type: 'output.published',
    occurredAt: minutesAgo(3),
    actor: { kind: 'bot', id: 'bot_build', displayName: 'Build assistant' },
    spaceId: id(1),
    target: { kind: 'file', id: id(12) },
    version: 1
  },
  {
    eventId: id(202),
    type: 'file.revision_published',
    occurredAt: minutesAgo(18),
    actor: person(1, 'Test Nora'),
    spaceId: id(1),
    target: { kind: 'file', id: id(11) },
    version: 3
  },
  {
    eventId: id(203),
    type: 'membership.joined',
    occurredAt: minutesAgo(64),
    actor: person(2, 'Test Eli'),
    spaceId: id(1),
    target: { kind: 'account', id: 'acct_test_2' },
    status: 'member'
  }
]

export const INVITES: SpaceInvite[] = [
  {
    inviteId: id(301),
    spaceId: id(4),
    title: 'Q1 roadmap',
    inviter: person(1, 'Test Nora'),
    recipientAccountId: 'acct_test_3',
    role: 'member',
    state: 'pending',
    expiresAt: daysFromNow(6),
    version: 1,
    sharesHistory: true
  }
]

export function fakeApi(overrides: Partial<SharedSpacesApi> = {}): SharedSpacesApi {
  const capabilities = {
    version: 1 as const,
    spaces: true,
    files: true,
    documents: false,
    shares: false,
    activity: true
  }
  const find = (spaceId: string): SpaceSummary =>
    SPACES.find((space) => space.spaceId === spaceId) ?? SPACES[0]
  return {
    capabilities: async () => capabilities,
    listSpaces: async () => SPACES,
    getSpace: async (spaceId) => find(spaceId),
    updateSpace: async (spaceId) => find(spaceId),
    listMembers: async () => MEMBERS,
    updateMember: async (_space, accountId) =>
      MEMBERS.find((m) => m.accountId === accountId) ?? MEMBERS[0],
    listInvites: async () => [],
    createInvite: async () => INVITES[0],
    revokeInvite: async () => INVITES[0],
    listIncomingInvites: async () => INVITES,
    previewInvite: async () => INVITES[0],
    acceptInvite: async () => SPACES[0],
    listFiles: async (spaceId) => (spaceId === id(1) ? FILES : FILES.slice(0, 1)),
    listRevisions: async () => [FILES[0].latestRevision],
    selectFile: async () => null,
    publishVersion: async () => ({ status: 'published', file: FILES[0] }),
    resolveConflict: async () => ({ status: 'published', file: FILES[0] }),
    openRevision: async () => ({ opened: true, saved: false }),
    downloadRevision: async () => ({ saved: true }),
    downloadDraft: async () => ({ saved: true }),
    listDocuments: async () => [],
    listCachedDocuments: async () => [],
    createDocument: async () => {
      throw new Error('fixture')
    },
    documentPresence: async () => [],
    ensureConversation: async (conversationId) => find(conversationId),
    listActivity: async (spaceId) => (spaceId === id(1) ? ACTIVITY : []),
    listBotOutputs: async () => [],
    approveBotOutput: async () => {
      throw new Error('fixture')
    },
    declineBotOutput: async () => {
      throw new Error('fixture')
    },
    reviewBotOutput: async () => ({ opened: true, saved: false }),
    onChanged: () => () => undefined,
    ...overrides
  }
}

export const FAKE_API = fakeApi()
