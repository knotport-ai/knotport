import { describe, expect, it } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  type ChatSnapshot,
  type GroupBotMemberView
} from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { BotModelPolicyStore } from '../bots/bot-model-policy-store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { privateModeDirectChatHooks } from './desktop-private-mode-chat-hooks'

const OWNER = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const PEER_ENDPOINT = `person:${PEER}:primary` as const
const STRANGER_ENDPOINT = 'person:acct_33333333333333333333333333333333:primary' as const
const DM_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-0011223344bb')
const BOT_ID = BotIdSchema.parse('bot_research')

function botMember(mentionableBy: GroupBotMemberView['mentionableBy']): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: BOT_ID,
    ownerAccountId: OWNER,
    invitedByAccountId: OWNER,
    displayName: 'Research desk',
    avatarDescriptor: {
      source: 'generated',
      style: 'fixture',
      seed: 'fixture',
      rendererVersion: null,
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'claude',
    accessScope: 'participant_conversations',
    mentionableBy,
    speakingMode: 'when_mentioned',
    membershipState: 'active',
    hostOnline: true,
    joinedAt: '',
    leftAt: null
  }
}

function chatWithPeerDm(mentionableBy: GroupBotMemberView['mentionableBy']): ChatSnapshot {
  return {
    status: 'ready',
    accountId: OWNER,
    reachable: true,
    realtimeConnected: true,
    revision: 1,
    groups: [],
    conversationsByPeer: {
      [PEER]: {
        id: DM_ID,
        peerAccountId: PEER,
        peerActive: true,
        botMembers: [botMember(mentionableBy)],
        latestSequence: 0,
        deliveredSequence: 0,
        readSequence: 0,
        peerDeliveredSequence: 0,
        peerReadSequence: 0,
        readOutboxSequence: 0,
        unreadCount: 0,
        lastMessage: null,
        updatedAt: ''
      }
    }
  }
}

function policyRuntime(store: BotModelPolicyStore): KnotportRuntimeService {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hooks read only the runtime's model policy store.
  return { botModelPolicies: store } as unknown as KnotportRuntimeService
}

describe('privateModeDirectChatHooks', () => {
  it("finds the owner's People DM with a Private Mode peer, and no other chat", () => {
    const hooks = privateModeDirectChatHooks({
      accountId: OWNER,
      readChat: () => chatWithPeerDm('members'),
      getRuntime: () => null
    })
    expect(hooks.resolveDirectConversationId?.(PEER_ENDPOINT)).toBe(DM_ID)
    expect(hooks.resolveDirectConversationId?.(STRANGER_ENDPOINT)).toBeNull()
    const loading = privateModeDirectChatHooks({
      accountId: OWNER,
      readChat: () => undefined,
      getRuntime: () => null
    })
    expect(loading.resolveDirectConversationId?.(PEER_ENDPOINT)).toBeNull()
  })

  it("lets the peer mention a bot only as the DM's Bot access allows", () => {
    const allowed = privateModeDirectChatHooks({
      accountId: OWNER,
      readChat: () => chatWithPeerDm('members'),
      getRuntime: () => null
    })
    expect(allowed.isPeerAllowedBot?.(PEER_ENDPOINT, BOT_ID)).toBe(true)
    expect(allowed.isPeerAllowedBot?.(STRANGER_ENDPOINT, BOT_ID)).toBe(false)
    const ownerOnly = privateModeDirectChatHooks({
      accountId: OWNER,
      readChat: () => chatWithPeerDm('owner'),
      getRuntime: () => null
    })
    expect(ownerOnly.isPeerAllowedBot?.(PEER_ENDPOINT, BOT_ID)).toBe(false)
  })

  it("reads the owner's local pick for the DM from the store the DM's Bot settings write", () => {
    let file: string | null = null
    const store = new BotModelPolicyStore({
      read: () => file,
      write: (text) => {
        file = text
      }
    })
    store.set(BOT_ID, DM_ID, { mode: 'pin', setup: { agent: 'codex' } })
    const hooks = privateModeDirectChatHooks({
      accountId: OWNER,
      readChat: () => chatWithPeerDm('members'),
      getRuntime: () => policyRuntime(store)
    })
    const dm = hooks.resolveDirectConversationId?.(PEER_ENDPOINT)
    expect(dm && hooks.resolveModelPolicy?.(BOT_ID, dm)).toEqual({
      mode: 'pin',
      setup: { agent: 'codex' }
    })
    // A host still starting has no store yet: the chat follows the bot.
    const starting = privateModeDirectChatHooks({
      accountId: OWNER,
      readChat: () => chatWithPeerDm('members'),
      getRuntime: () => null
    })
    expect(starting.resolveModelPolicy?.(BOT_ID, DM_ID)).toBeNull()
  })
})
