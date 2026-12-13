// Presentational fixture for the unified Group chat (light & dark): mixed person + bot mosaic,
// human & bot messages, system event line, Today date divider, and refined composer.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { UnifiedGroupChatView } from './UnifiedGroupChat'
import {
  DirectChatBotMentionPopover,
  DirectChatBotPermissionPrompt
} from '../people/DirectChatBotMentionBar'
import { NativeChatComposerCard } from '../native-chat/composer/editor/NativeChatComposerCard'

const SHU = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const LIN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_remember_anything')
const BOT_OWNER_ONLY_ID = BotIdSchema.parse('bot_private_notes')
const BOT_MUTED_ID = BotIdSchema.parse('bot_quiet_watcher')

const FIXTURE_OWN_BOT = {
  id: 'bot_remember_anything',
  name: 'Remember anything',
  hostId: 'local' as const,
  folder: 'remember',
  folderWorkspaceId: 'fw-remember',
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
}

const SAMPLE_GROUP: GroupConversationView = {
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
      lastDeliveredSequence: 5,
      lastReadSequence: 5,
      joinedAt: new Date(FIXTURE_NOW - 3_600_000).toISOString(),
      leftAt: null
    },
    {
      kind: 'person',
      accountId: LIN,
      displayName: 'Lin',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 5,
      lastReadSequence: 5,
      joinedAt: new Date(FIXTURE_NOW - 3_500_000).toISOString(),
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Remember anything',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'remember-seed',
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
      joinedAt: new Date(FIXTURE_NOW - 3_400_000).toISOString(),
      leftAt: null
    }
  ],
  latestSequence: 5,
  deliveredSequence: 5,
  readSequence: 5,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: new Date(FIXTURE_NOW - 60_000).toISOString()
}

const SAMPLE_MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440101'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde101'),
    conversationId: CONV_ID,
    serverSeq: 1,
    senderId: SHU,
    senderKind: 'system',
    senderBotId: null,
    kind: 'event',
    body: '',
    metadata: {
      event: 'bot_invited',
      actor_account_id: SHU,
      display_name: 'Remember anything'
    },
    createdAt: new Date(FIXTURE_NOW - 15 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440102'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde102'),
    conversationId: CONV_ID,
    serverSeq: 2,
    senderId: LIN,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Hey @Remember anything, can you summarize our Phase 4b launch checklist?',
    createdAt: new Date(FIXTURE_NOW - 10 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440103'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde103'),
    conversationId: CONV_ID,
    serverSeq: 3,
    senderId: SHU,
    senderKind: 'bot',
    senderBotId: BOT_ID,
    kind: 'bot_reply',
    body: 'Here is the current checklist:\n1. Shared group-wire codecs & v2 SQLite migration\n2. One-time legacy bot_groups import via import-history\n3. Unified Groups sidebar & polished chat bubbles',
    createdAt: new Date(FIXTURE_NOW - 9 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440104'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde104'),
    conversationId: CONV_ID,
    serverSeq: 4,
    senderId: SHU,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Looks spot on. Let’s capture the light & dark screenshots and run check:changed next.',
    createdAt: new Date(FIXTURE_NOW - 2 * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  }
]

const noop = (): void => {}

export const unifiedGroupChat = defineFixture({
  width: 920,
  render: () => (
    <div className="h-[680px]">
      <UnifiedGroupChatView
        group={SAMPLE_GROUP}
        accountId={SHU}
        messages={SAMPLE_MESSAGES}
        localBots={[FIXTURE_OWN_BOT]}
        onSend={noop}
        onRetry={noop}
        onDiscard={noop}
        onManageMembers={noop}
        nowMs={FIXTURE_NOW}
      />
    </div>
  )
})

const STRICT_MENTIONS_GROUP: GroupConversationView = {
  ...SAMPLE_GROUP,
  botMembers: [
    ...SAMPLE_GROUP.botMembers,
    {
      ...SAMPLE_GROUP.botMembers[0]!,
      botId: BOT_OWNER_ONLY_ID,
      ownerAccountId: LIN,
      invitedByAccountId: LIN,
      displayName: 'Lin private notes',
      mentionableBy: 'owner'
    },
    {
      ...SAMPLE_GROUP.botMembers[0]!,
      botId: BOT_MUTED_ID,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Quiet watcher',
      speakingMode: 'muted'
    }
  ]
}

export const unifiedGroupChatMentionsAndStatus = defineFixture({
  width: 920,
  render: () => (
    <div className="h-[780px]">
      <UnifiedGroupChatView
        group={STRICT_MENTIONS_GROUP}
        accountId={SHU}
        messages={[SAMPLE_MESSAGES[1]!, SAMPLE_MESSAGES[2]!]}
        localBots={[FIXTURE_OWN_BOT]}
        activeRuns={[
          {
            runId: 'run-live-1',
            botId: BOT_ID,
            ownerAccountId: SHU,
            state: 'working',
            startedAt: Date.now() - 12_000,
            stepLabel: 'Searching web'
          },
          {
            runId: 'run-offline-1',
            botId: BOT_MUTED_ID,
            ownerAccountId: SHU,
            state: 'offline',
            startedAt: null,
            stepLabel: null
          }
        ]}
        initialDraft="@"
        onSend={noop}
        onRetry={noop}
        onDiscard={noop}
        onManageMembers={noop}
        nowMs={FIXTURE_NOW}
      />
    </div>
  )
})

export const directChatBotPermissionPrompt = defineFixture({
  width: 680,
  render: () => (
    <div className="bg-chat-canvas p-6">
      <div className="mx-auto max-w-[600px]">
        <DirectChatBotPermissionPrompt
          personName="Lin"
          bot={FIXTURE_OWN_BOT}
          onChoose={noop}
          onDismiss={noop}
        />
        <DirectChatBotMentionPopover
          candidates={[
            FIXTURE_OWN_BOT,
            { ...FIXTURE_OWN_BOT, id: 'bot_code_review', name: 'Code reviewer' }
          ].map((bot) => ({
            botId: bot.id,
            name: bot.name,
            isOwn: true,
            inChat: bot.id === 'bot_code_review',
            ownerName: null,
            localBot: bot
          }))}
          selectedIndex={0}
          onHoverIndex={noop}
          onSelect={noop}
        />
        <NativeChatComposerCard>
          <div className="px-2.5 py-2 text-sm text-chat-foreground-strong">
            Hey @Remember anything can you summarize our release notes?
          </div>
        </NativeChatComposerCard>
      </div>
    </div>
  )
})
