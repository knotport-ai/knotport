import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat } from './bot-chat-tree'
import { emptyChatTopics, type ChatTopics } from './bot-chat-topics'
import {
  activeBotChatGroups,
  botChatGroupArchivePlan,
  botChatGroupArchiveView,
  botChatGroupPlacer
} from './bot-chat-group-archive'

const chat = (chatId: string, extra: Partial<BotChatTreeChat> = {}): BotChatTreeChat => ({
  chatId,
  title: chatId,
  origin: 'side',
  closed: false,
  unread: false,
  lastActiveAt: 100,
  live: 'idle',
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  ...extra
})

const placed = (groupId: string | null, order = 0) =>
  ({ groupId, order, source: 'manual', locked: true }) as const

function topics(): ChatTopics {
  return {
    ...emptyChatTopics(),
    groups: [
      { id: 'research', name: 'Research', order: 0, collapsed: false, nameLocked: true },
      {
        id: 'trips',
        name: 'Trips',
        order: 1,
        collapsed: false,
        nameLocked: true,
        archivedAt: 50,
        archiveKept: ['pinned-trip']
      }
    ],
    assignments: {
      paper: placed('research'),
      trip: placed('trips'),
      'pinned-trip': placed('trips'),
      gone: placed('deleted-group')
    }
  }
}

describe('botChatGroupArchiveView', () => {
  it('keeps an archived group hidden while only chats its archive kept are listed', () => {
    const view = botChatGroupArchiveView(topics(), ['paper', 'pinned-trip'])
    expect([...view.archived]).toEqual(['trips'])
    expect([...view.revived]).toEqual([])
  })

  it('brings an archived group back when another of its chats lists in the sidebar again', () => {
    const view = botChatGroupArchiveView(topics(), ['paper', 'trip'])
    expect([...view.archived]).toEqual([])
    expect([...view.revived]).toEqual(['trips'])
  })

  it('reports nothing when no group is archived', () => {
    const view = botChatGroupArchiveView({ ...topics(), groups: [] }, ['paper'])
    expect(view.archived.size).toBe(0)
    expect(view.revived.size).toBe(0)
  })
})

describe('botChatGroupPlacer', () => {
  it('lists chats of archived or deleted groups under Ungrouped, never orphaned', () => {
    const data = topics()
    const place = botChatGroupPlacer(data, botChatGroupArchiveView(data, []).archived)
    expect(place('paper')).toBe('research')
    expect(place('pinned-trip')).toBeNull()
    expect(place('gone')).toBeNull()
    expect(place('loose')).toBeNull()
  })
})

describe('activeBotChatGroups', () => {
  it('leaves archived groups out of every group picker', () => {
    expect(activeBotChatGroups(topics().groups).map((group) => group.id)).toEqual(['research'])
  })
})

describe('botChatGroupArchivePlan', () => {
  it('takes idle chats (inactive ones too) and keeps pinned, busy and waiting ones listed', () => {
    const data: ChatTopics = {
      ...topics(),
      assignments: {
        idle: placed('research'),
        inactive: placed('research'),
        pinned: placed('research'),
        busy: placed('research'),
        unread: placed('research'),
        archived: placed('research'),
        closed: placed('research'),
        other: placed('trips')
      }
    }
    const chats = [
      chat('idle'),
      chat('inactive', { lastActiveAt: 1 }),
      chat('pinned'),
      chat('busy', { live: 'replying' }),
      chat('unread', { unread: true }),
      chat('archived', { archivedAt: 10 }),
      chat('closed', { closed: true }),
      chat('other'),
      chat('home', { origin: 'home' })
    ]
    const plan = botChatGroupArchivePlan({
      groupId: 'research',
      topics: data,
      archived: new Set(),
      chats,
      listed: new Set(['idle', 'pinned', 'busy', 'unread', 'home']),
      pinned: (entry) => entry.chatId === 'pinned'
    })
    expect(plan.chatIds).toEqual(['idle', 'inactive', 'unread'])
    expect(plan.keep).toEqual(['pinned', 'busy', 'unread'])
  })

  it('plans Ungrouped from chats with no group, a deleted group or an archived group', () => {
    const data = topics()
    const plan = botChatGroupArchivePlan({
      groupId: null,
      topics: data,
      archived: new Set(['trips']),
      chats: [chat('loose'), chat('gone'), chat('trip'), chat('paper')],
      listed: new Set(['loose', 'gone', 'trip', 'paper']),
      pinned: () => false
    })
    expect(plan.chatIds).toEqual(['loose', 'gone', 'trip'])
    expect(plan.keep).toEqual([])
  })
})
