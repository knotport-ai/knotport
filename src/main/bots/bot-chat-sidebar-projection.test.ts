import { describe, expect, it } from 'vitest'
import {
  SIDEBAR_FIXTURE,
  SIDEBAR_FIXTURE_NOW,
  sidebarChat
} from '../../shared/bots/bot-chat-sidebar.test-fixture'
import type { BotChatSidebar } from '../../shared/bots/bot-chat-sidebar'
import { projectBotChatSidebar, type BotChatSidebarInput } from './bot-chat-sidebar-projection'

const project = (extra: Partial<BotChatSidebarInput> = {}): BotChatSidebar =>
  projectBotChatSidebar({ ...SIDEBAR_FIXTURE, ...extra })
const ids = (rows: readonly { chatId: string }[]): string[] => rows.map((row) => row.chatId)
const activeIds = (sidebar: BotChatSidebar): string[] => [
  ...(sidebar.home ? [sidebar.home.chatId] : []),
  ...sidebar.groups.flatMap((group) => ids(group.chats)),
  ...ids(sidebar.others)
]
const historyIds = (sidebar: BotChatSidebar): string[] => ids(sidebar.history)

describe('projectBotChatSidebar', () => {
  it('sorts every chat into Home, its group, the others or History', () => {
    const sidebar = project()
    expect(sidebar.viewMode).toBe('topic')
    expect(sidebar.revision).toBe(7)
    expect(sidebar.home?.chatId).toBe('home')
    expect(sidebar.groups.map((group) => ({ ...group, chats: ids(group.chats) }))).toEqual([
      { id: 'app', name: 'App', collapsed: false, chats: ['app-first', 'app-second'] },
      { id: 'trips', name: 'Road Trips', collapsed: true, chats: ['trip'] },
      { id: 'revived', name: 'Revived', collapsed: false, chats: ['revived-active'] },
      { id: 'empty', name: 'Empty', collapsed: false, chats: [] },
      {
        id: null,
        name: null,
        collapsed: false,
        chats: [
          'pinned-old',
          'archived-revived',
          'loose-newer',
          'loose-older',
          'stale-restored',
          'stale-viewed'
        ]
      }
    ])
    expect(ids(sidebar.others)).toEqual(['sync-run-active', 'slack-thread', 'negotiation'])
    expect(
      sidebar.history.map(({ chatId, reason, groupName }) => [chatId, reason, groupName])
    ).toEqual([
      ['archived-chat', 'archived', undefined],
      ['retired-hidden', 'archived', 'Retired'],
      ['ended', 'ended', undefined],
      ['stale', 'inactive', undefined],
      ['former-home', 'formerHome', undefined],
      ['revived-stale', 'inactive', undefined]
    ])
  })

  it('keeps finished automation runs out of the sidebar and History, and a running one in others', () => {
    const sidebar = project()
    const finished = [1, 2, 3, 4, 5].map((run) => `sync-run-${run}`)
    expect(ids(SIDEBAR_FIXTURE.tree.chats)).toEqual(expect.arrayContaining(finished))
    for (const chatId of finished) {
      expect(activeIds(sidebar)).not.toContain(chatId)
      expect(historyIds(sidebar)).not.toContain(chatId)
    }
    expect(ids(sidebar.others)).toContain('sync-run-active')
    // Long finished, it is still not History's; pinned, it is back among the others.
    const old = sidebarChat('old-run', 10 * 24 * 60 * 60 * 1000, { origin: 'automation' })
    const tree = { chats: [old], workspaceChats: {} }
    expect(historyIds(project({ tree }))).toEqual([])
    expect(project({ tree, pinnedChatIds: ['old-run'] }).others).toMatchObject([
      { chatId: 'old-run', pinned: true }
    ])
  })

  it('brings an archived chat back once something happens in it', () => {
    expect(activeIds(project())).toContain('archived-revived')
    expect(historyIds(project())).not.toContain('archived-revived')
    const archivedSince = {
      ...SIDEBAR_FIXTURE.topics,
      archived: {
        'archived-revived': {
          at: SIDEBAR_FIXTURE_NOW,
          activeAt: SIDEBAR_FIXTURE_NOW,
          by: 'manual' as const
        }
      }
    }
    expect(historyIds(project({ topics: archivedSince }))).toContain('archived-revived')
  })

  it('keeps a pinned old chat in the sidebar, by its own id or its running session’s', () => {
    for (const pin of ['pinned-old', 'pinned-live']) {
      const sidebar = project({ pinnedChatIds: [pin] })
      expect(sidebar.groups.at(-1)?.chats[0]).toMatchObject({ chatId: 'pinned-old', pinned: true })
      expect(historyIds(sidebar)).not.toContain('pinned-old')
    }
    const unpinned = project({ pinnedChatIds: [] })
    expect(activeIds(unpinned)).not.toContain('pinned-old')
    expect(unpinned.history).toContainEqual(
      expect.objectContaining({ chatId: 'pinned-old', pinned: false, reason: 'inactive' })
    )
  })

  it('shows an archived group again only while one of its chats is listed', () => {
    expect(project().groups.map((group) => group.id)).toContain('revived')
    const quiet = project({
      tree: {
        chats: SIDEBAR_FIXTURE.tree.chats.filter((chat) => chat.chatId !== 'revived-active'),
        workspaceChats: {}
      }
    })
    expect(quiet.groups.map((group) => group.id)).not.toContain('revived')
    expect(quiet.history).toContainEqual(
      expect.objectContaining({ chatId: 'revived-stale', groupName: 'Revived' })
    )
  })

  it('keeps a chat on the caller’s screen in the sidebar however long it was idle', () => {
    expect(activeIds(project())).toContain('stale-viewed')
    const away = project({ activeSessionIds: [] })
    expect(activeIds(away)).not.toContain('stale-viewed')
    expect(away.history).toContainEqual(
      expect.objectContaining({ chatId: 'stale-viewed', reason: 'inactive' })
    )
  })

  it('lists the time view’s ordinary chats as one group, pinned first and then newest', () => {
    const sidebar = project({ topics: { ...SIDEBAR_FIXTURE.topics, viewMode: 'time' } })
    expect(sidebar.viewMode).toBe('time')
    expect(sidebar.groups).toHaveLength(1)
    expect(sidebar.groups[0]).toMatchObject({ id: null, name: null, collapsed: false })
    expect(ids(sidebar.groups[0]!.chats)).toEqual([
      'pinned-old',
      'app-second',
      'archived-revived',
      'revived-active',
      'loose-newer',
      'trip',
      'loose-older',
      'app-first',
      'stale-restored',
      'stale-viewed'
    ])
    expect(ids(sidebar.others)).toEqual(['sync-run-active', 'slack-thread', 'negotiation'])
  })

  it('carries each chat’s workers and items', () => {
    const source = SIDEBAR_FIXTURE.tree.chats.find((chat) => chat.chatId === 'app-first')
    expect(project().groups[0]?.chats[0]).toEqual({
      ...source,
      pinned: false,
      unreadReplies: 0,
      quietActivity: false
    })
  })

  it('counts each row, and the bot as their exact sum, a former Home included', () => {
    const unread = new Map([
      ['app-first', 3],
      ['app-second', 2]
    ])
    const tree = {
      ...SIDEBAR_FIXTURE.tree,
      chats: SIDEBAR_FIXTURE.tree.chats.map((chat) => {
        const count = unread.get(chat.chatId) ?? (chat.formerHomeAt ? 1 : 0)
        return {
          ...chat,
          unread: false,
          unseen: false,
          replyHistory: {
            paneKey: chat.chatId,
            turns: Array.from({ length: count }, (_, at) => ({ id: `${at}`, at })),
            baseline: 0,
            quiet: chat.origin === 'home' && !chat.formerHomeAt ? [{ id: 'wake', at: 9 }] : []
          }
        }
      })
    }
    const total = (sidebar: ReturnType<typeof project>) =>
      [
        ...(sidebar.home ? [sidebar.home] : []),
        ...sidebar.groups.flatMap((group) => group.chats),
        ...sidebar.others,
        ...sidebar.history.filter((row) => row.reason === 'formerHome')
      ].reduce((sum, row) => sum + row.unreadReplies, 0)
    const sidebar = project({ tree })
    expect(sidebar.home).toMatchObject({ unreadReplies: 0, quietActivity: true })
    expect(sidebar.unreadReplies).toBeGreaterThanOrEqual(5)
    expect(sidebar).toMatchObject({ unreadReplies: total(sidebar), muted: false })
    const muted = project({ tree, topics: { ...SIDEBAR_FIXTURE.topics, muted: true } })
    expect(muted).toMatchObject({ unreadReplies: 0, quietActivity: true, muted: true })
    expect(total(muted)).toBe(total(sidebar))
    // The group chat this bot answers in counts that reply on its own row.
    const shared = project({ tree, sharedSessionIds: new Set(['app-first']) })
    expect(shared.unreadReplies).toBe(sidebar.unreadReplies - 3)
  })
})
