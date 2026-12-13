import { defineFixture } from '../../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../../component-fixtures/fixture-people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { UnifiedGroupChatView } from '../UnifiedGroupChat'

const SHU = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const LIN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const MAYA = AccountIdSchema.parse('acct_ab12345678901234567890abcdef1234')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const REVIEWER_ID = BotIdSchema.parse('bot_reviewer')
const PLANNER_ID = BotIdSchema.parse('bot_planner')
const DELEGATION_ID = DelegationIdSchema.parse('660e8400-e29b-41d4-a716-446655440901')
const DELEGATION_MSG_SERVER_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde205')

const LOCAL_BOTS = [
  {
    id: 'bot_reviewer',
    name: 'Reviewer',
    hostId: 'local' as const,
    folder: 'reviewer',
    folderWorkspaceId: 'fw-reviewer',
    agent: 'claude' as const,
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'bot_planner',
    name: 'Planner',
    hostId: 'local' as const,
    folder: 'planner',
    folderWorkspaceId: 'fw-planner',
    agent: 'codex' as const,
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
]

const GROUP: GroupConversationView = {
  id: CONV_ID,
  kind: 'group',
  title: 'Release crew',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    {
      kind: 'person',
      accountId: SHU,
      displayName: 'Shu',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 8,
      lastReadSequence: 8,
      joinedAt: new Date(FIXTURE_NOW - 7_200_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'person',
      accountId: LIN,
      displayName: 'Lin',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 8,
      lastReadSequence: 8,
      joinedAt: new Date(FIXTURE_NOW - 7_100_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'person',
      accountId: MAYA,
      displayName: 'Maya',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 8,
      lastReadSequence: 8,
      joinedAt: new Date(FIXTURE_NOW - 7_000_000).toISOString(),
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: REVIEWER_ID,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Reviewer',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'reviewer-seed',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: new Date(FIXTURE_NOW - 6_900_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'bot',
      botId: PLANNER_ID,
      ownerAccountId: LIN,
      invitedByAccountId: LIN,
      displayName: 'Planner',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'planner-seed',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'codex',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: new Date(FIXTURE_NOW - 6_800_000).toISOString(),
      leftAt: null
    }
  ],
  latestSequence: 8,
  deliveredSequence: 8,
  readSequence: 8,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: new Date(FIXTURE_NOW - 30_000).toISOString()
}

const MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440201'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde201'),
    conversationId: CONV_ID,
    serverSeq: 1,
    senderId: SHU,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Morning! Ready to cut the v1.4.215 release candidate once migration tests are green.',
    createdAt: new Date(FIXTURE_NOW - 28 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440202'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde202'),
    conversationId: CONV_ID,
    serverSeq: 2,
    senderId: LIN,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'I rebased the SQLite sync branch and fixed the lock contention edge case.',
    createdAt: new Date(FIXTURE_NOW - 24 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440203'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde203'),
    conversationId: CONV_ID,
    serverSeq: 3,
    senderId: MAYA,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Hey @Reviewer can you audit the group message rail diff for light/dark parity?',
    mentions: [{ kind: 'bot', botId: REVIEWER_ID, label: 'Reviewer' }],
    createdAt: new Date(FIXTURE_NOW - 18 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440204'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde204'),
    conversationId: CONV_ID,
    serverSeq: 4,
    senderId: SHU,
    senderKind: 'bot',
    senderBotId: REVIEWER_ID,
    kind: 'bot_reply',
    body: 'All 7 sender hue tokens have light and dark values in main.css.\nDesign-system lint and react-doctor checks passed with zero issues.',
    createdAt: new Date(FIXTURE_NOW - 17 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440205'),
    serverId: DELEGATION_MSG_SERVER_ID,
    conversationId: CONV_ID,
    serverSeq: 5,
    senderId: LIN,
    senderKind: 'person',
    senderBotId: null,
    kind: 'delegation',
    body: 'Verify macOS & Windows installer artifacts before tagging',
    metadata: { delegation_id: DELEGATION_ID, subject: 'Verify installer artifacts' },
    createdAt: new Date(FIXTURE_NOW - 12 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440206'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde206'),
    conversationId: CONV_ID,
    serverSeq: 6,
    senderId: SHU,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Hey @Planner please draft the rollout checklist for tonight.',
    mentions: [{ kind: 'bot', botId: PLANNER_ID, label: 'Planner' }],
    createdAt: new Date(FIXTURE_NOW - 7 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440207'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde207'),
    conversationId: CONV_ID,
    serverSeq: 7,
    senderId: LIN,
    senderKind: 'bot',
    senderBotId: PLANNER_ID,
    kind: 'bot_reply',
    body: '1. Freeze release branch\n2. Run smoke suite and sign notarized DMG',
    createdAt: new Date(FIXTURE_NOW - 6 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440208'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde208'),
    conversationId: CONV_ID,
    serverSeq: 8,
    senderId: MAYA,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Awesome, I will monitor telemetry after the rollout starts.',
    createdAt: new Date(FIXTURE_NOW - 2 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  }
]

const DELEGATIONS: DelegationView[] = [
  {
    id: DELEGATION_ID,
    conversationId: CONV_ID,
    originMessageId: DELEGATION_MSG_SERVER_ID,
    clientOperationId: '770e8400-e29b-41d4-a716-446655440901',
    fromKind: 'person',
    fromAccountId: LIN,
    fromBotId: null,
    toKind: 'bot',
    toAccountId: LIN,
    toBotId: PLANNER_ID,
    passedFromBotId: null,
    purpose: 'handoff',
    subject: 'Verify macOS & Windows installer artifacts',
    details: 'Check SHA-256 digests and notarization ticket',
    passToOwner: true,
    state: 'done',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: 'Checksums and notarization verified.',
    resultAttachmentIds: [],
    declineReason: null,
    version: 2,
    createdAt: new Date(FIXTURE_NOW - 12 * 60_000).toISOString(),
    updatedAt: new Date(FIXTURE_NOW - 11 * 60_000).toISOString(),
    settledAt: new Date(FIXTURE_NOW - 11 * 60_000).toISOString()
  }
]

const noop = (): void => {}
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function GroupRailScene(): React.JSX.Element {
  return (
    <div className="h-[680px]">
      <UnifiedGroupChatView
        group={GROUP}
        accountId={SHU}
        messages={MESSAGES}
        localBots={LOCAL_BOTS}
        delegations={DELEGATIONS}
        onSend={noop}
        onRetry={noop}
        onDiscard={noop}
        onManageMembers={noop}
        nowMs={FIXTURE_NOW}
      />
    </div>
  )
}

export const hoverPreview = defineFixture({
  width: 920,
  render: () => <GroupRailScene />,
  interact: async (frame) => {
    await pause(300)
    const ticks = frame.querySelectorAll('[data-group-rail-tick]')
    const botTick = ticks[2]
    botTick?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
    await pause(300)
  }
})

export const expandedFilterPanel = defineFixture({
  width: 920,
  render: () => <GroupRailScene />,
  interact: async (frame) => {
    await pause(300)
    const trigger = frame.querySelector<HTMLButtonElement>('[data-group-rail-list-trigger]')
    trigger?.click()
    await pause(250)
  }
})
