// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  botItemBelongsToConversation,
  botItemLinksToConversation,
  collectConversationScopedChatIds,
  filterConversationAssociatedTabs,
  filterConversationScopedBotItems
} from './conversation-item-scoping'

const ME_ID = AccountIdSchema.parse('acct_me')
const RIYA_ID = AccountIdSchema.parse('acct_riya')
const ALEX_ID = AccountIdSchema.parse('acct_alex')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const OTHER_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')

function makeBotItem(overrides: Partial<BotItem> & { uid: string; number: number }): BotItem {
  return {
    owner: { botId: 'bot-nextknotport', name: 'nextknotport' },
    title: 'Sample item',
    description: null,
    doneMeans: null,
    status: 'waiting',
    chat: { id: 'sess-dev', kind: 'chat', title: 'dev' },
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    links: [],
    version: 1,
    lastEventId: 'e1',
    othersLastEventId: 'e1',
    snoozedUntil: null,
    lastActivityAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    closedAt: null,
    ...overrides
  }
}

function makeTab(overrides: Partial<ConversationAssociatedTab> = {}): ConversationAssociatedTab {
  return {
    id: 'tab-1',
    originKind: 'people',
    accountId: ME_ID,
    originId: RIYA_ID,
    conversationId: DM_CONV_ID,
    kind: 'agent-chat',
    title: 'nextknotport · Handoff',
    worktreeId: 'folder:fw-1',
    tabId: 'agent-session:sess-handoff-1',
    sessionId: 'sess-handoff-1',
    agent: 'claude',
    botId: 'bot-nextknotport',
    botHostId: 'local',
    botName: 'nextknotport',
    source: 'handoff',
    inheritedContext: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('conversation-item-scoping', () => {
  it('excludes unrelated Home Chat, dev, and other-conversation Bot items while keeping strictly scoped ones', () => {
    const scopedChatIds = new Set(
      collectConversationScopedChatIds({
        conversationId: DM_CONV_ID,
        boundSessionIds: ['bot-group-member-riya-1'],
        associatedTabs: [makeTab({ sessionId: 'sess-handoff-1' })]
      })
    )
    const scope = {
      scopedChatIds,
      scopedDelegationIds: new Set(['del-this-conv']),
      peopleConversationId: DM_CONV_ID
    }

    const items: BotItem[] = [
      makeBotItem({
        uid: 'unrelated-dev',
        number: 43,
        title: 'Unrelated dev item',
        chat: { id: 'sess-dev', kind: 'chat', title: 'dev' }
      }),
      makeBotItem({
        uid: 'unrelated-home',
        number: 44,
        title: 'Unrelated Home Chat item',
        chat: { id: 'sess-home', kind: 'home', title: null }
      }),
      makeBotItem({
        uid: 'unrelated-other-dm',
        number: 45,
        title: 'Other DM item',
        chat: {
          id: 'bot-group-member-alex-1',
          kind: 'chat',
          title: 'Alex',
          startedIn: `dm:${OTHER_CONV_ID}`
        }
      }),
      makeBotItem({
        uid: 'scoped-bound-session',
        number: 88,
        title: 'Item from this DM bot session',
        chat: { id: 'bot-group-member-riya-1', kind: 'chat', title: 'Riya Patel' }
      }),
      makeBotItem({
        uid: 'scoped-handoff-session',
        number: 89,
        title: 'Item from spawned handoff tab',
        chat: { id: 'sess-handoff-1', kind: 'chat', title: 'Handoff' }
      }),
      makeBotItem({
        uid: 'scoped-origin-after-reconnect',
        number: 91,
        title: 'Item from a previous session for this DM',
        chat: {
          id: 'previous-session',
          kind: 'chat',
          title: 'Riya Patel',
          startedIn: `dm:${DM_CONV_ID}`
        }
      }),
      makeBotItem({
        uid: 'scoped-delegation-link',
        number: 90,
        title: 'Item linked to this conversation delegation',
        chat: { id: 'sess-delegation-worker', kind: 'chat', title: 'Worker' },
        links: [{ kind: 'delegation', ref: 'del-this-conv' }]
      })
    ]

    expect(filterConversationScopedBotItems(items, scope).map((item) => item.uid)).toEqual([
      'scoped-bound-session',
      'scoped-handoff-session',
      'scoped-origin-after-reconnect',
      'scoped-delegation-link'
    ])
    expect(botItemBelongsToConversation(items[0]!, scope)).toBe(false)
    expect(botItemBelongsToConversation(items[1]!, scope)).toBe(false)
    expect(botItemBelongsToConversation(items[2]!, scope)).toBe(false)
  })

  it('strictly filters associated tabs by originKind, accountId, originId, and conversationId', () => {
    const tabs = [
      makeTab({ id: 'matching', originId: RIYA_ID, conversationId: DM_CONV_ID }),
      makeTab({ id: 'matching-null-conv', originId: RIYA_ID, conversationId: null }),
      makeTab({ id: 'wrong-origin', originId: ALEX_ID, conversationId: OTHER_CONV_ID }),
      makeTab({ id: 'wrong-kind', originKind: 'group', originId: RIYA_ID }),
      makeTab({ id: 'wrong-conv', originId: RIYA_ID, conversationId: OTHER_CONV_ID })
    ]

    const filtered = filterConversationAssociatedTabs(tabs, {
      originKind: 'people',
      accountId: ME_ID,
      originId: RIYA_ID,
      conversationId: DM_CONV_ID
    })

    expect(filtered.map((tab) => tab.id)).toEqual(['matching', 'matching-null-conv'])
  })
})

describe('botItemLinksToConversation', () => {
  const linked = (ref: string, kind: 'url' | 'file' = 'url') =>
    botItemLinksToConversation({ links: [{ kind, ref }] }, DM_CONV_ID)

  it.each(['dm', 'direct', 'group'])('takes a %s link to this conversation', (kind) => {
    expect(linked(`knotport://people/${kind}/${DM_CONV_ID}`)).toBe(true)
    expect(linked(`knotport://people/${kind}/${DM_CONV_ID}/message/srv%3A1`)).toBe(true)
  })

  it('takes nothing else', () => {
    expect(linked(`knotport://people/dm/${OTHER_CONV_ID}`)).toBe(false)
    expect(linked(`knotport://people/dm/${DM_CONV_ID}0`)).toBe(false)
    expect(linked(`knotport://people/${DM_CONV_ID}`)).toBe(false)
    expect(linked(`https://example.org/?to=knotport://people/dm/${DM_CONV_ID}`)).toBe(false)
    expect(linked(`knotport://people/dm/${DM_CONV_ID}`, 'file')).toBe(false)
  })
})
