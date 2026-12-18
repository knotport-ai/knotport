import type { Bot } from '../../../../shared/bot-types'
import {
  BotIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'

export const LOCAL_BOT: Bot = {
  id: 'bot_uninvited_local',
  name: 'Planner',
  hostId: 'local',
  folder: 'secret',
  folderWorkspaceId: 'fw-secret',
  agent: 'claude',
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

export const SHU = AccountIdSchema.parse('acct_11111111111111111111111111111111')
export const LIN = AccountIdSchema.parse('acct_22222222222222222222222222222222')
export const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
export const BOT_OPEN = BotIdSchema.parse('bot_remember')
export const BOT_OWNER_ONLY = BotIdSchema.parse('bot_owner_only')
export const BOT_MUTED = BotIdSchema.parse('bot_muted')
export const BOT_LEFT = BotIdSchema.parse('bot_left')

export const GROUP: GroupConversationView = {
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
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: LIN,
      displayName: 'Lin',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_OPEN,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Remember anything',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's1',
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
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_OWNER_ONLY,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Private notes',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's2',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'owner',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_MUTED,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Quiet watcher',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's3',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'muted',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_LEFT,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Removed bot',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 's4',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'left',
      hostOnline: true,
      joinedAt: '2026-12-07T00:00:00Z',
      leftAt: '2026-12-07T01:00:00Z'
    }
  ],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: '2026-12-07T00:00:00Z'
}
