import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import { BotGroupSidebarEntry } from '../bots/BotGroupSidebarEntry'
import { UnifiedGroupChatView } from '../bots/UnifiedGroupChat'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ForwardTarget } from './forward-message-format'
import { ForwardMessageDialog } from './ForwardMessageDialog'

const SHU = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const RIYA = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_SCOUT_ID = BotIdSchema.parse('bot_scout')

const FIXTURE_BOT_SCOUT: Bot = {
  id: 'bot_scout',
  name: 'Release Scout',
  hostId: 'local',
  folder: 'release-scout',
  folderWorkspaceId: 'fw-scout',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'session-scout',
  createdAt: 1,
  updatedAt: 1
}

const FIXTURE_BOT_REVIEWER: Bot = {
  ...FIXTURE_BOT_SCOUT,
  id: 'bot_reviewer',
  name: 'Diff Reviewer',
  agent: 'codex',
  folder: 'diff-reviewer',
  folderWorkspaceId: 'fw-reviewer',
  chatSessionId: 'session-reviewer'
}

const SAMPLE_BOT_GROUP: BotGroup = {
  id: 'group-release',
  name: 'Release crew',
  hostId: 'local',
  revision: 1,
  folder: 'release-crew',
  folderWorkspaceId: 'fw-release',
  createdAt: FIXTURE_NOW - 600_000,
  speaking: 'when_mentioned',
  members: [
    { botId: 'bot_scout', sessionId: 'bot-group-member-main-1' },
    { botId: 'bot_reviewer', sessionId: 'bot-group-member-main-2' }
  ],
  threads: [
    {
      id: 'thread-new-1',
      createdAt: FIXTURE_NOW - 120_000,
      members: [
        { botId: 'bot_scout', sessionId: 'bot-group-member-t1-1' },
        { botId: 'bot_reviewer', sessionId: 'bot-group-member-t1-2' }
      ]
    },
    {
      id: 'thread-named-1',
      createdAt: FIXTURE_NOW - 240_000,
      title: 'Staging regression triage',
      members: [
        { botId: 'bot_scout', sessionId: 'bot-group-member-t2-1' },
        { botId: 'bot_reviewer', sessionId: 'bot-group-member-t2-2' }
      ]
    }
  ]
}

const SAMPLE_HOME: FolderWorkspace = {
  id: 'fw-release',
  projectGroupId: 'pg-bots',
  name: 'Release crew',
  folderPath: '/tmp/release-crew',
  linkedTask: null,
  comment: '',
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  createdAt: FIXTURE_NOW - 600_000,
  updatedAt: FIXTURE_NOW - 30_000,
  lastActivityAt: FIXTURE_NOW - 30_000
}

const SAMPLE_UNIFIED_GROUP: GroupConversationView = {
  id: CONV_ID,
  kind: 'group',
  title: 'Release planning',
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
      lastDeliveredSequence: 4,
      lastReadSequence: 4,
      joinedAt: new Date(FIXTURE_NOW - 3_600_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'person',
      accountId: RIYA,
      displayName: 'Riya Patel',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 4,
      lastReadSequence: 4,
      joinedAt: new Date(FIXTURE_NOW - 3_500_000).toISOString(),
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_SCOUT_ID,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Release Scout',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'scout',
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
      joinedAt: new Date(FIXTURE_NOW - 3_000_000).toISOString(),
      leftAt: null
    }
  ],
  latestSequence: 4,
  deliveredSequence: 4,
  readSequence: 4,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: new Date(FIXTURE_NOW - 60_000).toISOString()
}

const GROUP_MESSAGES: MessageView[] = [
  {
    serverId: ServerMessageIdSchema.parse('0193a600-0000-7000-8000-000000000101'),
    serverSeq: 1,
    clientId: ClientMessageIdSchema.parse('0193a600-0000-7000-8000-000000000101'),
    conversationId: CONV_ID,
    senderId: RIYA,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Did the nightly migration suite finish cleanly on staging?',
    createdAt: new Date(FIXTURE_NOW - 240_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    serverId: ServerMessageIdSchema.parse('0193a600-0000-7000-8000-000000000102'),
    serverSeq: 2,
    clientId: ClientMessageIdSchema.parse('0193a600-0000-7000-8000-000000000102'),
    conversationId: CONV_ID,
    senderId: SHU,
    senderKind: 'bot',
    senderBotId: BOT_SCOUT_ID,
    kind: 'bot_reply',
    body: 'All 48 checks passed. Latency stayed under 12 ms at p95 across both regions.',
    createdAt: new Date(FIXTURE_NOW - 120_000).toISOString(),
    state: 'read',
    failureReason: null
  }
]

const SAMPLE_TARGETS: ForwardTarget[] = [
  {
    kind: 'bot',
    id: 'bot:local:bot_scout',
    label: 'Release Scout',
    subtitle: 'Claude Code',
    bot: FIXTURE_BOT_SCOUT
  },
  {
    kind: 'bot',
    id: 'bot:local:bot_reviewer',
    label: 'Diff Reviewer',
    subtitle: 'Codex',
    bot: FIXTURE_BOT_REVIEWER
  },
  {
    kind: 'bot-group',
    id: 'bot-group:local:group-release',
    label: 'Release crew',
    subtitle: '2 bots',
    group: SAMPLE_BOT_GROUP,
    memberBots: [FIXTURE_BOT_SCOUT, FIXTURE_BOT_REVIEWER]
  },
  {
    kind: 'unified-group',
    id: `unified-group:${CONV_ID}`,
    label: 'Release planning',
    subtitle: '2 people · 1 bot',
    group: SAMPLE_UNIFIED_GROUP
  },
  {
    kind: 'person',
    id: `person:${RIYA}`,
    label: 'Riya Patel',
    subtitle: '@riya',
    person: {
      id: RIYA,
      name: 'Riya Patel',
      handle: '@riya',
      face: { kind: 'generated', seed: 'riya-seed' },
      presence: { kind: 'online' },
      agentsAllowed: true
    }
  },
  {
    kind: 'session',
    id: 'session:sess-auth',
    label: 'Fix auth token refresh',
    subtitle: 'Codex · knotport',
    sessionId: 'sess-auth',
    hostId: 'local',
    agent: 'codex'
  }
]

export const groupThreadMenu = defineFixture({
  width: 320,
  render: () => (
    <div className="h-[260px] bg-sidebar p-3 text-sidebar-foreground">
      <BotGroupSidebarEntry
        group={SAMPLE_BOT_GROUP}
        home={SAMPLE_HOME}
        members={[FIXTURE_BOT_SCOUT, FIXTURE_BOT_REVIEWER]}
        isActive={false}
        activeRoomId="thread-new-1"
        onOpen={() => {}}
        onManageMembers={() => {}}
        onDelete={() => {}}
        dragHandle={false}
      />
    </div>
  ),
  interact: async (frame) => {
    const row = frame.querySelector('[data-bot-sidebar-chat="thread-new-1"]')
    const rect = row?.getBoundingClientRect()
    row?.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: (rect?.left ?? 40) + 40,
        clientY: (rect?.top ?? 40) + 10
      })
    )
    await new Promise(requestAnimationFrame)
  }
})

export const messageContextMenu = defineFixture({
  width: 560,
  render: () => (
    <div className="h-[420px]">
      <UnifiedGroupChatView
        group={SAMPLE_UNIFIED_GROUP}
        accountId={SHU}
        messages={GROUP_MESSAGES}
        localBots={[FIXTURE_BOT_SCOUT]}
        nowMs={FIXTURE_NOW}
        onSend={() => {}}
        onRetry={() => {}}
        onDiscard={() => {}}
        onManageMembers={() => {}}
      />
    </div>
  ),
  interact: async (frame) => {
    const msg = frame.querySelector('[data-contact-message="0193a600-0000-7000-8000-000000000102"]')
    const rect = msg?.getBoundingClientRect()
    msg?.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: (rect?.left ?? 80) + 60,
        clientY: (rect?.top ?? 120) + 12
      })
    )
    await new Promise(requestAnimationFrame)
  }
})

export const forwardDialog = defineFixture({
  width: 640,
  render: () => (
    <div className="h-[580px] bg-background p-6">
      <ForwardMessageDialog
        open
        payload={{
          text: 'All 48 checks passed. Latency stayed under 12 ms at p95 across both regions.',
          senderName: 'Release Scout',
          sourceLabel: 'Release planning'
        }}
        onOpenChange={() => {}}
        targetsOverride={SAMPLE_TARGETS}
        onDispatch={async () => {}}
      />
    </div>
  )
})
