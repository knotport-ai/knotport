import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import {
  ConversationIdSchema,
  type ChatSnapshot
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import type { PeopleSnapshot } from '../../people/people-view-model'
import * as botSessionOpen from '../bot-session-open'
import { openBotItemChatTarget } from './BotItemChatLink'
import { botItemChatTarget, resolveBotItemChatTitle } from './bot-item-chat-target'

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const ALEX = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const GROUP_CONV_ID = ConversationIdSchema.parse('0193a600-9988-7000-8abc-001122334499')

const t: Translate = ((_key: string, defaultValue?: string) => defaultValue ?? _key) as Translate

function readyChatSnapshot(): ChatSnapshot {
  return {
    status: 'ready',
    accountId: ME,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {
      [ALEX]: {
        id: DM_CONV_ID,
        peerAccountId: ALEX,
        peerActive: true,
        latestSequence: 1,
        deliveredSequence: 1,
        readSequence: 1,
        peerDeliveredSequence: 1,
        peerReadSequence: 1,
        readOutboxSequence: 1,
        unreadCount: 0,
        lastMessage: null,
        updatedAt: '2026-12-09T00:00:00.000Z'
      }
    },
    groups: [
      {
        id: GROUP_CONV_ID,
        kind: 'group',
        title: 'Design Squad',
        groupAvatarAsset: null,
        origin: 'native',
        syncState: 'synced',
        folderWorkspaceId: null,
        speakingMode: 'when_mentioned',
        closedAt: null,
        closedByAccountId: null,
        members: [],
        botMembers: [],
        latestSequence: 1,
        deliveredSequence: 1,
        readSequence: 1,
        unreadCount: 0,
        needsYouCount: 0,
        lastMessage: null,
        sidebarOrder: 0,
        updatedAt: '2026-12-09T00:00:00.000Z'
      }
    ],
    botSessionIdsByConversation: {
      [DM_CONV_ID]: ['bot-group-member-68d7cc4a-4000-417f-a80c-196787023c6a'],
      [GROUP_CONV_ID]: ['bot-group-member-group-session-1']
    },
    revision: 1
  }
}

function readyPeopleSnapshot(): PeopleSnapshot {
  return {
    kind: 'ready',
    connection: 'connected',
    accountId: ME,
    myHandle: null,
    contacts: [
      {
        id: ALEX,
        name: 'Alex Chen',
        handle: '@alex',
        face: { kind: 'generated', seed: 'alex' },
        presence: { kind: 'online' },
        agentsAllowed: true,
        cardAllowed: true
      }
    ],
    incoming: [],
    outgoing: []
  }
}

describe('botItemChatTarget and resolveBotItemChatTitle', () => {
  it('routes a deleted original chat to Home Chat while preserving live standalone chat targets', () => {
    const live = makeTestBotItem(1, {
      chat: { id: 'side-1', kind: 'chat', title: 'Side chat' }
    })
    expect(botItemChatTarget({ chatSessionId: 'home-1' }, live)).toEqual({
      kind: 'bot-session',
      sessionId: 'side-1',
      isHome: false,
      gone: false
    })

    const deleted = makeTestBotItem(2, {
      chat: { id: 'side-deleted', kind: 'chat', title: 'Old chat', gone: true }
    })
    expect(botItemChatTarget({ chatSessionId: 'home-1' }, deleted)).toEqual({
      kind: 'bot-session',
      sessionId: 'home-1',
      isHome: true,
      gone: true
    })

    expect(botItemChatTarget({ chatSessionId: null }, deleted)).toEqual({
      kind: 'bot-session',
      sessionId: null,
      isHome: false,
      gone: true
    })
  })

  it('routes a People 1:1 DM bot item to contact-chat and strips raw <frozen_turn_identity> title', () => {
    const dirty =
      '<frozen_turn_identity> conversation_id: 68d7cc4a-4000-417f-a80c-196787023c6a conversation_kind: direct'
    const item = makeTestBotItem(48, {
      chat: {
        id: 'bot-group-member-68d7cc4a-4000-417f-a80c-196787023c6a',
        kind: 'chat',
        title: dirty,
        startedIn: `dm:${DM_CONV_ID}`
      }
    })

    const target = botItemChatTarget({ chatSessionId: 'home-1' }, item, {
      chatSnapshot: readyChatSnapshot(),
      peopleSnapshot: readyPeopleSnapshot()
    })
    expect(target).toEqual({
      kind: 'contact-chat',
      accountId: ME,
      personId: ALEX,
      conversationId: DM_CONV_ID,
      title: 'Alex Chen',
      sessionId: null,
      isHome: false,
      gone: false
    })
    expect(resolveBotItemChatTitle(item, target, t)).toBe('Alex Chen')

    // Even for a confined non-owner session ID derived from the bound DM session.
    const confinedItem = makeTestBotItem(49, {
      chat: {
        id: 'bot-group-member-68d7cc4a-4000-417f-a80c-196787023c6a-confined-a1b2c3d4e5f6',
        kind: 'chat',
        title: dirty
      }
    })
    const confinedTarget = botItemChatTarget({ chatSessionId: 'home-1' }, confinedItem, {
      chatSnapshot: readyChatSnapshot(),
      peopleSnapshot: null
    })
    expect(confinedTarget).toMatchObject({
      kind: 'contact-chat',
      accountId: ME,
      personId: ALEX,
      conversationId: DM_CONV_ID
    })
    expect(resolveBotItemChatTitle(confinedItem, confinedTarget, t)).toBe('Direct message')
  })

  it('routes a Unified Group bot item to group-chat with the group title', () => {
    const item = makeTestBotItem(50, {
      chat: {
        id: 'bot-group-member-group-session-1',
        kind: 'chat',
        title: '<frozen_turn_identity> conversation_id: group',
        startedIn: `group:${GROUP_CONV_ID}`
      }
    })
    const target = botItemChatTarget({ chatSessionId: 'home-1' }, item, {
      chatSnapshot: readyChatSnapshot()
    })
    expect(target).toEqual({
      kind: 'group-chat',
      accountId: ME,
      conversationId: GROUP_CONV_ID,
      title: 'Design Squad',
      sessionId: null,
      isHome: false,
      gone: false
    })
    expect(resolveBotItemChatTitle(item, target, t)).toBe('Design Squad')
  })

  it('keeps legacy local Bot Group sessions routable while falling back unmapped background sessions to Home Chat', () => {
    const legacyGroup = {
      id: 'legacy-1',
      name: 'Release room',
      members: [{ botId: 'bot-1', sessionId: 'bot-group-member-legacy-room' }]
    } as unknown as BotGroup

    const legacyItem = makeTestBotItem(51, {
      chat: { id: 'bot-group-member-legacy-room', kind: 'chat', title: 'Release room' }
    })
    expect(
      botItemChatTarget({ chatSessionId: 'home-1' }, legacyItem, {
        chatSnapshot: { status: 'off' },
        legacyBotGroups: [legacyGroup]
      })
    ).toEqual({
      kind: 'bot-session',
      sessionId: 'bot-group-member-legacy-room',
      isHome: false,
      gone: false
    })

    // Unmapped background DM/private/confined session never calls openBotSession on the unopenable ID.
    for (const unmappedId of [
      'bot-group-member-unmapped-dm',
      'private-bot-abcdef012345',
      'session-x-confined-0123456789ab'
    ]) {
      const item = makeTestBotItem(52, {
        chat: {
          id: unmappedId,
          kind: 'chat',
          title: '<frozen_turn_identity> conversation_id: unmapped',
          startedIn: 'dm:missing-conv'
        }
      })
      const target = botItemChatTarget({ chatSessionId: 'home-1' }, item, {
        chatSnapshot: { status: 'off' },
        legacyBotGroups: [legacyGroup]
      })
      expect(target).toEqual({
        kind: 'bot-session',
        sessionId: 'home-1',
        isHome: false,
        gone: false,
        fallbackToHome: true
      })
      expect(resolveBotItemChatTitle(item, target, t)).toBe('Direct message')
    }
  })

  describe('openBotItemChatTarget click routing', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('opens People DM, Unified Group, or Home Chat fallback without calling openBotSession on unopenable shared IDs', () => {
      const openContactChat = vi.fn()
      const openGroupChat = vi.fn()
      vi.spyOn(useAppStore, 'getState').mockReturnValue({
        openContactChat,
        openGroupChat
      } as unknown as ReturnType<typeof useAppStore.getState>)
      const openSessionSpy = vi.spyOn(botSessionOpen, 'openBotSession').mockImplementation(() => {})
      const bot = { id: 'bot-1', chatSessionId: 'home-1' } as unknown as Bot

      openBotItemChatTarget(bot, {
        kind: 'contact-chat',
        accountId: ME,
        personId: ALEX,
        conversationId: DM_CONV_ID,
        title: 'Alex Chen',
        sessionId: null,
        isHome: false,
        gone: false
      })
      expect(openContactChat).toHaveBeenCalledWith({ accountId: ME, personId: ALEX })
      expect(openSessionSpy).not.toHaveBeenCalled()

      openBotItemChatTarget(bot, {
        kind: 'group-chat',
        accountId: ME,
        conversationId: GROUP_CONV_ID,
        title: 'Design Squad',
        sessionId: null,
        isHome: false,
        gone: false
      })
      expect(openGroupChat).toHaveBeenCalledWith({
        accountId: ME,
        conversationId: GROUP_CONV_ID
      })
      expect(openSessionSpy).not.toHaveBeenCalled()

      openBotItemChatTarget(bot, {
        kind: 'bot-session',
        sessionId: 'home-1',
        isHome: false,
        gone: false,
        fallbackToHome: true
      })
      expect(openSessionSpy).toHaveBeenCalledWith(bot, 'home-1')
    })
  })
})
