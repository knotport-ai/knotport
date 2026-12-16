// Full-window fixtures for Group Chat Private Copilot multi-suggestion Option A (Light & Dark).
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../../component-fixtures/fixture-people'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import {
  buildPrivateCopilotSourceLink,
  type PrivateCopilotConversationSnapshot
} from '../../../../../shared/conversations/private-copilot'
import { UnifiedGroupChatView } from '../../bots/UnifiedGroupChat'

const OWNER_ID = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const LIN_ID = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const MARCO_ID = AccountIdSchema.parse('acct_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_release_ops')
const MSG_CLIENT_1 = ClientMessageIdSchema.parse('0193a600-0001-7000-8000-000000000001')
const MSG_SERVER_1 = ServerMessageIdSchema.parse('0193a600-1001-7000-8000-000000000001')
const MSG_CLIENT_2 = ClientMessageIdSchema.parse('0193a600-0002-7000-8000-000000000002')
const MSG_SERVER_2 = ServerMessageIdSchema.parse('0193a600-1002-7000-8000-000000000002')
const MSG_CLIENT_3 = ClientMessageIdSchema.parse('0193a600-0003-7000-8000-000000000003')
const MSG_SERVER_3 = ServerMessageIdSchema.parse('0193a600-1003-7000-8000-000000000003')
const MSG_CLIENT_4 = ClientMessageIdSchema.parse('0193a600-0004-7000-8000-000000000004')
const MSG_SERVER_4 = ServerMessageIdSchema.parse('0193a600-1004-7000-8000-000000000004')
const MSG_CLIENT_5 = ClientMessageIdSchema.parse('0193a600-0005-7000-8000-000000000005')
const MSG_SERVER_5 = ServerMessageIdSchema.parse('0193a600-1005-7000-8000-000000000005')

const FIXTURE_BOT = {
  id: 'bot_release_ops',
  name: 'Release Ops',
  hostId: 'local' as const,
  folder: 'release-ops',
  folderWorkspaceId: 'fw-release-ops',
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

const FIXTURE_GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'Launch Readiness',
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
      accountId: OWNER_ID,
      displayName: 'Alex',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 14,
      lastReadSequence: 14,
      joinedAt: new Date(FIXTURE_NOW - 7_200_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'person',
      accountId: LIN_ID,
      displayName: 'Lin',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 14,
      lastReadSequence: 14,
      joinedAt: new Date(FIXTURE_NOW - 7_100_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'person',
      accountId: MARCO_ID,
      displayName: 'Marco',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 14,
      lastReadSequence: 14,
      joinedAt: new Date(FIXTURE_NOW - 7_000_000).toISOString(),
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: OWNER_ID,
      invitedByAccountId: OWNER_ID,
      displayName: 'Release Ops',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'release-ops-seed',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'codex',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'when_mentioned',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: new Date(FIXTURE_NOW - 6_900_000).toISOString(),
      leftAt: null
    }
  ],
  latestSequence: 14,
  deliveredSequence: 14,
  readSequence: 14,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: new Date(FIXTURE_NOW - 30_000).toISOString()
}

const FIXTURE_MESSAGES: MessageView[] = [
  {
    clientId: MSG_CLIENT_1,
    serverId: MSG_SERVER_1,
    conversationId: GROUP_ID,
    serverSeq: 10,
    senderId: MARCO_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Staging build 2.14.0 passed smoke checks. Waiting on the final rollout checklist before tagging.',
    createdAt: new Date(FIXTURE_NOW - 480_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: MSG_CLIENT_2,
    serverId: MSG_SERVER_2,
    conversationId: GROUP_ID,
    serverSeq: 11,
    senderId: OWNER_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Nice — I will double check the migration notes after standup.',
    createdAt: new Date(FIXTURE_NOW - 360_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: MSG_CLIENT_3,
    serverId: MSG_SERVER_3,
    conversationId: GROUP_ID,
    serverSeq: 12,
    senderId: LIN_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Can you confirm the p95 sync latency numbers and send the customer changelog draft before 4pm today?',
    createdAt: new Date(FIXTURE_NOW - 180_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: MSG_CLIENT_4,
    serverId: MSG_SERVER_4,
    conversationId: GROUP_ID,
    serverSeq: 13,
    senderId: MARCO_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Also please verify whether the macOS notarization ticket refreshed cleanly on the arm64 artifact.',
    createdAt: new Date(FIXTURE_NOW - 120_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: MSG_CLIENT_5,
    serverId: MSG_SERVER_5,
    conversationId: GROUP_ID,
    serverSeq: 14,
    senderId: LIN_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Should we schedule the customer beta webinar for Thursday morning or wait until Monday?',
    createdAt: new Date(FIXTURE_NOW - 45_000).toISOString(),
    state: 'read',
    failureReason: null
  }
]

const FIXTURE_COPILOT: PrivateCopilotConversationSnapshot = {
  accountId: OWNER_ID,
  conversationId: GROUP_ID,
  config: {
    conversationId: GROUP_ID,
    enabled: true,
    paused: false,
    preferredBotId: BOT_ID,
    enabledAtSequence: 9,
    enabledAtMs: FIXTURE_NOW - 600_000,
    updatedAtMs: FIXTURE_NOW - 600_000
  },
  suggestions: [
    {
      id: 'sugg-webinar-timing',
      conversationId: GROUP_ID,
      conversationKind: 'group',
      sourceMessageKey: `srv:${MSG_SERVER_5}`,
      sourceServerId: MSG_SERVER_5,
      sourceClientId: MSG_CLIENT_5,
      sourceServerSeq: 14,
      sourceSenderId: LIN_ID,
      sourceSenderName: 'Lin',
      sourceExcerpt:
        'Should we schedule the customer beta webinar for Thursday morning or wait until Monday?',
      sourceLink: buildPrivateCopilotSourceLink('group', GROUP_ID, `srv:${MSG_SERVER_5}`),
      title: 'Decide customer beta webinar slot (Thursday morning vs. Monday)',
      summary: 'Lin asked whether to hold the beta webinar Thursday morning or Monday.',
      evidence:
        'Detected without @mention · Checked private notes for Launch Readiness (beta rollout starts Friday).',
      suggestedScope:
        'Compare Thursday morning vs. Monday webinar availability against the 2.14.0 beta rollout schedule and draft a short recommendation.',
      draftReply:
        'Let us aim for Monday morning so the 2.14.0 beta build has a full weekend of soak telemetry first.',
      status: 'pending',
      estimatedCostMicroUsd: 250,
      createdAtMs: FIXTURE_NOW - 40_000,
      updatedAtMs: FIXTURE_NOW - 40_000
    },
    {
      id: 'sugg-notarization',
      conversationId: GROUP_ID,
      conversationKind: 'group',
      sourceMessageKey: `srv:${MSG_SERVER_4}`,
      sourceServerId: MSG_SERVER_4,
      sourceClientId: MSG_CLIENT_4,
      sourceServerSeq: 13,
      sourceSenderId: MARCO_ID,
      sourceSenderName: 'Marco',
      sourceExcerpt:
        'Also please verify whether the macOS notarization ticket refreshed cleanly on the arm64 artifact.',
      sourceLink: buildPrivateCopilotSourceLink('group', GROUP_ID, `srv:${MSG_SERVER_4}`),
      title: 'Verify macOS arm64 notarization ticket for build 2.14.0',
      summary: 'Marco requested a notarization check on the arm64 release artifact.',
      evidence: 'Detected without @mention · Referenced staging build 2.14.0 arm64 artifact.',
      suggestedScope:
        'Verify the stapled macOS notarization ticket on the 2.14.0 arm64 build and summarize any warnings for my review.',
      draftReply: 'I will check the arm64 notarization staple status and confirm shortly.',
      status: 'pending',
      estimatedCostMicroUsd: 250,
      createdAtMs: FIXTURE_NOW - 115_000,
      updatedAtMs: FIXTURE_NOW - 115_000
    },
    {
      id: 'sugg-release-changelog',
      conversationId: GROUP_ID,
      conversationKind: 'group',
      sourceMessageKey: `srv:${MSG_SERVER_3}`,
      sourceServerId: MSG_SERVER_3,
      sourceClientId: MSG_CLIENT_3,
      sourceServerSeq: 12,
      sourceSenderId: LIN_ID,
      sourceSenderName: 'Lin',
      sourceExcerpt:
        'Can you confirm the p95 sync latency numbers and send the customer changelog draft before 4pm today?',
      sourceLink: buildPrivateCopilotSourceLink('group', GROUP_ID, `srv:${MSG_SERVER_3}`),
      title: 'Confirm p95 sync latency and draft 2.14.0 customer changelog by 4pm',
      summary: 'Lin requested latency metrics and the changelog draft before 4pm today.',
      evidence:
        'Detected without @mention · Checked private notes for Launch Readiness (staging 2.14.0 ready).',
      suggestedScope:
        'Pull the latest 2.14.0 p95 sync latency metrics and prepare a short customer-facing changelog draft for my private review before 4pm.',
      draftReply:
        'On it — I will pull the 2.14.0 p95 latency numbers and share the changelog draft well before 4pm.',
      status: 'pending',
      estimatedCostMicroUsd: 250,
      createdAtMs: FIXTURE_NOW - 175_000,
      updatedAtMs: FIXTURE_NOW - 175_000
    }
  ],
  tasks: [
    {
      id: 'task-migration-check',
      conversationId: GROUP_ID,
      conversationKind: 'group',
      suggestionId: null,
      sourceMessageKey: `srv:${MSG_SERVER_1}`,
      sourceLink: buildPrivateCopilotSourceLink('group', GROUP_ID, `srv:${MSG_SERVER_1}`),
      sourceClientId: MSG_CLIENT_1,
      botItemUid: 'item-private-migration',
      targetBotId: FIXTURE_BOT.id,
      targetBotName: FIXTURE_BOT.name,
      delegatedSessionId: 'session-private-subthread-1',
      providerAgent: 'codex',
      providerModel: 'gpt-5.6-sol',
      title: 'Verify 2.14.0 rollout checklist and migration notes',
      scope: 'Review the 2.14.0 rollout checklist for breaking migrations.',
      status: 'working',
      progressNote: 'Delegated to Release Ops in a private sub-thread.',
      resultSummary: null,
      createdAtMs: FIXTURE_NOW - 420_000,
      updatedAtMs: FIXTURE_NOW - 240_000
    }
  ],
  notifications: [],
  activeEvaluations: 0,
  limitState: 'ok',
  dailySpentMicroUsd: 750,
  dailyCostCapMicroUsd: 50_000
}

const noop = () => {}

export const groupPrivateCopilotFullWindow = defineFixture({
  width: 1280,
  render: () => (
    <div className="h-[820px] bg-chat-canvas">
      <UnifiedGroupChatView
        group={FIXTURE_GROUP}
        accountId={OWNER_ID}
        messages={FIXTURE_MESSAGES}
        localBots={[FIXTURE_BOT]}
        onSend={noop}
        onRetry={noop}
        onDiscard={noop}
        onManageMembers={noop}
        nowMs={FIXTURE_NOW}
        privateCopilotOverride={FIXTURE_COPILOT}
        privateCopilotInitialOpen
      />
    </div>
  )
})

export const groupPrivateCopilotExpanded = defineFixture({
  width: 1280,
  render: () => (
    <div className="h-[820px] bg-chat-canvas">
      <UnifiedGroupChatView
        group={FIXTURE_GROUP}
        accountId={OWNER_ID}
        messages={FIXTURE_MESSAGES}
        localBots={[FIXTURE_BOT]}
        onSend={noop}
        onRetry={noop}
        onDiscard={noop}
        onManageMembers={noop}
        nowMs={FIXTURE_NOW}
        privateCopilotOverride={FIXTURE_COPILOT}
        privateCopilotInitialOpen
        privateCopilotInitialShowAll
      />
    </div>
  )
})
