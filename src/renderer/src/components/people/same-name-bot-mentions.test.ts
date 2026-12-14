import { describe, expect, it } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  type DirectConversationView,
  type GroupBotMemberView,
  type GroupConversationView,
  type MessageMentionView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { makeTestBot } from '../../../../main/bots/bot.test-fixture'
import {
  reconcileTrackedMentionsOnEdit,
  recordTrackedMentionsOnPick,
  type TrackedMention
} from '../bots/tracked-mentions'
import {
  applyMentionReplacement,
  buildUnifiedGroupMentionCandidates,
  resolveGroupMentionsForSend
} from '../bots/unified-group-mentions'
import {
  registeredDirectChatBots,
  resolveDirectMentionsForSend
} from './direct-chat-bot-mention-resolve'
import { resolvePrivateMentionsForSend } from './private-mode/private-mode-bot-mentions'

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const OWN_BOT_ID = BotIdSchema.parse('bot_own_ask')
const PEER_BOT_ID = BotIdSchema.parse('bot_peer_ask')

function makeGroupBotMember(overrides: Partial<GroupBotMemberView>): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: OWN_BOT_ID,
    ownerAccountId: OWNER_ID,
    invitedByAccountId: OWNER_ID,
    displayName: 'Ask me anything',
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: 'ask',
      rendererVersion: 'gaze-3d-v1',
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'antigravity',
    accessScope: 'participant_conversations',
    membershipState: 'active',
    speakingMode: 'when_mentioned',
    mentionableBy: 'members',
    hostOnline: true,
    joinedAt: '2026-12-08T10:00:00.000Z',
    leftAt: null,
    ...overrides
  }
}

describe('same-name Bot mention disambiguation (1:1 DM, Private Mode, Unified Group)', () => {
  const ownBot = makeTestBot({ id: OWN_BOT_ID, name: 'Ask me anything', agent: 'antigravity' })
  const peerBotMember = makeGroupBotMember({
    botId: PEER_BOT_ID,
    ownerAccountId: PEER_ID,
    invitedByAccountId: PEER_ID,
    displayName: 'Ask me anything',
    mentionableBy: 'members'
  })
  const ownBotMember = makeGroupBotMember({
    botId: OWN_BOT_ID,
    ownerAccountId: OWNER_ID,
    invitedByAccountId: OWNER_ID,
    displayName: 'Ask me anything',
    mentionableBy: 'owner'
  })
  const directConversation: DirectConversationView = {
    id: CONV_ID,
    peerAccountId: PEER_ID,
    peerActive: true,
    latestSequence: 1,
    deliveredSequence: 1,
    readSequence: 1,
    peerDeliveredSequence: 1,
    peerReadSequence: 1,
    readOutboxSequence: 1,
    unreadCount: 0,
    lastMessage: null,
    updatedAt: '2026-12-08T10:00:00.000Z',
    // Put peer bot first in server snapshot order to prove client does not blindly trigger peer bot or both.
    botMembers: [peerBotMember, ownBotMember]
  }

  it('rechecks permission at send without redirecting a revoked pick to a same-name bot', () => {
    const picked = { kind: 'bot' as const, botId: PEER_BOT_ID, label: peerBotMember.displayName }
    for (const mentionableBy of ['owner', 'members', 'owner'] as const) {
      const conversation = {
        ...directConversation,
        botMembers: [{ ...peerBotMember, mentionableBy }, ownBotMember]
      }
      const input = {
        trimmed: '@Ask me anything',
        conversation,
        accountId: OWNER_ID
      }
      const expected = mentionableBy === 'members' ? [picked] : undefined
      expect(
        resolveDirectMentionsForSend({ ...input, pendingMentions: [picked], ownBots: [ownBot] })
      ).toEqual(expected)
      expect(
        resolveDirectMentionsForSend({
          ...input,
          conversation: { ...conversation, botMembers: [{ ...peerBotMember, mentionableBy }] },
          pendingMentions: [],
          ownBots: []
        })
      ).toEqual(expected)
    }
  })

  it('addresses the shared peer bot even when its ID also exists in a copied catalog', () => {
    const copied = makeTestBot({ id: PEER_BOT_ID, name: 'Old local name' })
    const unrelated = makeTestBot({ id: 'bot_copied_from_third_account', name: 'Copied helper' })
    const ownBots = registeredDirectChatBots([ownBot, copied, unrelated], [OWN_BOT_ID])
    expect(ownBots.map((bot) => bot.id)).toEqual([OWN_BOT_ID])
    expect(
      resolveDirectMentionsForSend({
        trimmed: '@Copied helper @Ask me anything',
        pendingMentions: [],
        conversation: { ...directConversation, botMembers: [peerBotMember] },
        ownBots: registeredDirectChatBots([copied, unrelated], []),
        accountId: OWNER_ID
      })
    ).toEqual([{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }])
  })

  it('triggers ONLY the exact selected bot_id in 1:1 DM when two Bots share the name "Ask me anything"', () => {
    const pickedOwn = applyMentionReplacement(
      '@Ask',
      { start: 0, end: 4, query: 'Ask' },
      'Ask me anything'
    )
    const trackedOwn = recordTrackedMentionsOnPick<MessageMentionView>({
      prevText: '@Ask',
      nextText: pickedOwn.text,
      triggerStart: 0,
      insertedName: 'Ask me anything',
      added: [{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }],
      existing: []
    })

    const ownResult = resolveDirectMentionsForSend({
      trimmed: pickedOwn.text.trim(),
      pendingMentions: trackedOwn.map((t) => t.mention),
      trackedMentions: trackedOwn,
      rawDraft: pickedOwn.text,
      conversation: directConversation,
      ownBots: [ownBot],
      accountId: OWNER_ID
    })
    expect(ownResult).toEqual([{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }])

    // Selecting peer's same-name Bot triggers ONLY peer's bot_id (1 run, not 2).
    const trackedPeer = recordTrackedMentionsOnPick<MessageMentionView>({
      prevText: '@Ask',
      nextText: pickedOwn.text,
      triggerStart: 0,
      insertedName: 'Ask me anything',
      added: [{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }],
      existing: []
    })
    const peerResult = resolveDirectMentionsForSend({
      trimmed: pickedOwn.text.trim(),
      pendingMentions: trackedPeer.map((t) => t.mention),
      trackedMentions: trackedPeer,
      rawDraft: pickedOwn.text,
      conversation: directConversation,
      ownBots: [ownBot],
      accountId: OWNER_ID
    })
    expect(peerResult).toEqual([{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }])
  })

  it('prunes replaced same-name picker selections and never emits 2 bots for 1 "@Ask me anything" token', () => {
    // Pick peer bot, delete text, then pick own bot.
    const firstPick = applyMentionReplacement(
      '@Ask',
      { start: 0, end: 4, query: 'Ask' },
      'Ask me anything'
    )
    let tracked: TrackedMention<MessageMentionView>[] = recordTrackedMentionsOnPick({
      prevText: '@Ask',
      nextText: firstPick.text,
      triggerStart: 0,
      insertedName: 'Ask me anything',
      added: [{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }],
      existing: []
    })
    tracked = reconcileTrackedMentionsOnEdit(firstPick.text, '@Ask', tracked)
    expect(tracked).toEqual([])

    const secondPick = applyMentionReplacement(
      '@Ask',
      { start: 0, end: 4, query: 'Ask' },
      'Ask me anything'
    )
    tracked = recordTrackedMentionsOnPick({
      prevText: '@Ask',
      nextText: secondPick.text,
      triggerStart: 0,
      insertedName: 'Ask me anything',
      added: [{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }],
      existing: tracked
    })
    const result = resolveDirectMentionsForSend({
      trimmed: secondPick.text.trim(),
      pendingMentions: tracked.map((t) => t.mention),
      trackedMentions: tracked,
      rawDraft: secondPick.text,
      conversation: directConversation,
      ownBots: [ownBot],
      accountId: OWNER_ID
    })
    expect(result).toEqual([{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }])

    // Even without tracked ranges, flat pendingMentions with 2 same-name picks for 1 occurrence keeps only the latest pick.
    const flatResult = resolveDirectMentionsForSend({
      trimmed: '@Ask me anything',
      pendingMentions: [
        { kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' },
        { kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }
      ],
      conversation: directConversation,
      ownBots: [ownBot],
      accountId: OWNER_ID
    })
    expect(flatResult).toEqual([{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }])
  })

  it('disambiguates manually typed "@Ask me anything" to sender own Bot (single match) in DM, Private Mode, and Group', () => {
    // 1:1 DM manual typing
    const dmManual = resolveDirectMentionsForSend({
      trimmed: '@Ask me anything create an artifact',
      pendingMentions: [],
      conversation: directConversation,
      ownBots: [ownBot],
      accountId: OWNER_ID
    })
    expect(dmManual).toEqual([{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }])

    // Private Mode manual typing & explicit peer pick
    const privateManual = resolvePrivateMentionsForSend({
      trimmed: '@Ask me anything create an artifact',
      pendingMentions: [],
      ownBots: [ownBot],
      peerAllowedBots: [{ botId: PEER_BOT_ID, name: 'Ask me anything' }]
    })
    expect(privateManual).toEqual([{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }])

    const privatePeerPick = resolvePrivateMentionsForSend({
      trimmed: '@Ask me anything',
      pendingMentions: [{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }],
      ownBots: [ownBot],
      peerAllowedBots: [{ botId: PEER_BOT_ID, name: 'Ask me anything' }]
    })
    expect(privatePeerPick).toEqual([{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }])

    // Unified Group: picker order prefers own bot, explicit peer pick emits only peer bot, manual typing emits only own bot.
    const group: Pick<GroupConversationView, 'members' | 'botMembers' | 'speakingMode'> = {
      members: [],
      botMembers: [peerBotMember, ownBotMember],
      speakingMode: 'when_mentioned'
    }
    const candidates = buildUnifiedGroupMentionCandidates(group, OWNER_ID, 'ask').filter(
      (c) => c.kind === 'bot'
    )
    expect(candidates.map((c) => c.botId)).toEqual([OWN_BOT_ID, PEER_BOT_ID])

    const groupPeerPick = resolveGroupMentionsForSend({
      trimmed: '@Ask me anything',
      pendingMentions: [{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }],
      group,
      selfAccountId: OWNER_ID
    })
    expect(groupPeerPick).toEqual([{ kind: 'bot', botId: PEER_BOT_ID, label: 'Ask me anything' }])

    const groupManual = resolveGroupMentionsForSend({
      trimmed: '@Ask me anything help',
      pendingMentions: [],
      group,
      selfAccountId: OWNER_ID
    })
    expect(groupManual).toEqual([{ kind: 'bot', botId: OWN_BOT_ID, label: 'Ask me anything' }])
  })
})
