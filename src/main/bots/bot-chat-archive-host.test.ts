import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { BotChatHostChat } from '../../shared/bots/bot-chat-tree-model'
import type { ChatTopics } from '../../shared/bots/bot-chat-topics'
import { BOT_CHAT_ARCHIVES_MAX } from '../../shared/bots/bot-chat-archive'
import { BOT_CHAT_TOPIC_METHODS } from '../runtime/rpc/methods/bots-chat-topics'
import type { RpcContext } from '../runtime/rpc/core'
import { editChatArchives } from './bot-chat-archive-edits'

const DAY = 24 * 60 * 60 * 1000
const NOW = 400 * DAY
const STALE = NOW - 10 * DAY
const IDLE = 7 * DAY

type Item = { chatId: string; madeBy: { botId: string; chatId: string } | null }
const mock = vi.hoisted(() => {
  const chats: BotChatHostChat[] = []
  const items: Item[] = []
  return {
    directory: '',
    notify: vi.fn(),
    chats,
    tabsUnavailable: false,
    items,
    extraCount: 0,
    itemsFail: false
  }
})
vi.mock('../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => mock.directory
}))
vi.mock('../knotport-profiles/profile-index-store', () => ({
  readExistingActiveKnotportProfile: async () => ({ profile: { id: 'local' } })
}))
vi.mock('./bot-chat-session', () => ({ runtimeBotChats: () => ({ sendToChat: vi.fn() }) }))
vi.mock('./bot-session-tabs', () => ({
  botOfSession: (_catalog: unknown, session: string) => (session === bot.chatSessionId ? bot : null)
}))
vi.mock('./bot-chat-tree-host', () => ({
  readSharedBotChatTreeParts: async () => ({
    tree: { chats: mock.chats, ...(mock.tabsUnavailable ? { tabsUnavailable: true } : {}) },
    rootOf: (id: string) => (id === 'successor' ? 'stale' : id)
  })
}))

const bot = makeTestBot({ chatSessionId: 'home-session' })

function chat(chatId: string, extra: Partial<BotChatHostChat> = {}): BotChatHostChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: STALE,
    unread: false,
    closed: false,
    tab: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...extra
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers only need the bot catalog, the items store and the notification sink with the isolated host readers above.
const context = {
  runtime: {
    bots: { assertEnabled: () => {}, list: () => [bot] },
    notifyBotsChanged: mock.notify,
    botItems: {
      existingStore: async () => ({
        list: async () => {
          if (mock.itemsFail) {
            throw new Error('items unavailable')
          }
          return {
            items: mock.items,
            counts: { working: mock.items.length + mock.extraCount }
          }
        }
      })
    }
  }
} as unknown as RpcContext
const write = BOT_CHAT_TOPIC_METHODS.find((m) => m.name === 'bots.chats.group.write')!
const list = BOT_CHAT_TOPIC_METHODS.find((m) => m.name === 'bots.chats.group.list')!

function edit(change: unknown, extra: Record<string, unknown> = {}): Promise<ChatTopics> {
  return write.handler(write.params.parse({ botId: bot.id, change, ...extra }), context)
}
function auto(chats: { chatId: string; activeAt: number }[]): Promise<ChatTopics> {
  return edit({ action: 'autoArchive', idleMs: IDLE, chats })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  mock.directory = mkdtempSync(join(tmpdir(), 'chat-archive-'))
  mock.notify.mockClear()
  mock.chats = []
  mock.tabsUnavailable = false
  mock.items = []
  mock.extraCount = 0
  mock.itemsFail = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(mock.directory, { recursive: true, force: true })
})

describe('bots.chats.group.write archive edits', () => {
  it('archives and restores a side chat by hand, notifying the groups read', async () => {
    mock.chats = [chat('stale'), chat('home', { origin: 'home' })]
    const archived = await edit({ action: 'archive', chatId: 'chat:successor' }, { manual: true })
    expect(archived.archived).toEqual({ stale: { at: NOW, activeAt: STALE, by: 'manual' } })
    expect(mock.notify).toHaveBeenCalledWith({ botIds: [bot.id], kinds: ['groups'] })
    await expect(edit({ action: 'archive', chatId: 'home' })).rejects.toThrow(
      'Expected an open side chat of this bot'
    )
    const restored = await edit({ action: 'unarchive', chatId: 'stale' })
    expect(restored.archived).toEqual({})
    expect(restored.restored).toEqual({ stale: NOW })
    // An older file keeps no archive; the list still answers with an empty one.
    expect((await list.handler(list.params.parse({ botId: bot.id }), context)).archived).toEqual({})
  })

  it('archives only chats still idle, untouched, tab-less and past the idle period on its own clock', async () => {
    mock.chats = [
      chat('stale'),
      chat('replying', { live: 'replying' }),
      chat('working', { runningTotal: 1 }),
      chat('tabbed', { tab: true }),
      chat('touched', { lastActiveAt: STALE + 5 }),
      chat('recent', { lastActiveAt: NOW - DAY }),
      chat('former-home', { formerHomeAt: STALE }),
      chat('teammate-home', { whoseHome: { accountId: 'ana' } }),
      chat('ended', { closed: true }),
      chat('slack', { origin: 'slack' })
    ]
    const result = await auto(
      mock.chats.map((entry) => ({ chatId: entry.chatId, activeAt: STALE }))
    )
    expect(Object.keys(result.archived ?? {})).toEqual(['stale'])
    expect(result.archived?.stale).toEqual({ at: NOW, activeAt: STALE, by: 'auto' })
    expect(result.canUndo).toBe(false)
  })

  it('never archives a chat an open item names, Planned and snoozed ones included', async () => {
    mock.chats = [chat('stale'), chat('made-it'), chat('free')]
    mock.items = [
      { chatId: 'successor', madeBy: null },
      { chatId: 'elsewhere', madeBy: { botId: bot.id, chatId: 'made-it' } }
    ]
    const result = await auto(
      mock.chats.map((entry) => ({ chatId: entry.chatId, activeAt: STALE }))
    )
    expect(Object.keys(result.archived ?? {})).toEqual(['free'])
  })

  it('archives nothing it cannot prove: no tab inventory, a failed or cut-short items read', async () => {
    mock.chats = [chat('stale')]
    const picks = [{ chatId: 'stale', activeAt: STALE }]
    mock.tabsUnavailable = true
    expect((await auto(picks)).archived).toEqual({})
    mock.tabsUnavailable = false
    mock.itemsFail = true
    expect((await auto(picks)).archived).toEqual({})
    mock.itemsFail = false
    mock.extraCount = 1
    expect((await auto(picks)).archived).toEqual({})
    mock.extraCount = 0
    expect(Object.keys((await auto(picks)).archived ?? {})).toEqual(['stale'])
  })

  it('lets a recent restore win and drops archives that new activity or a close superseded', async () => {
    mock.chats = [chat('stale'), chat('other'), chat('closing')]
    await auto(mock.chats.map((entry) => ({ chatId: entry.chatId, activeAt: STALE })))
    await edit({ action: 'unarchive', chatId: 'stale' })
    // The restored chat stays out for a full idle period; new activity and a close drop the others'.
    mock.chats = [
      chat('stale'),
      chat('other', { lastActiveAt: NOW - DAY }),
      chat('closing', { closed: true })
    ]
    const result = await auto([{ chatId: 'stale', activeAt: STALE }])
    expect(result.archived).toEqual({})
    expect(result.restored).toEqual({ stale: NOW })
  })

  it('archives a group of eligible idle chats in one batch while skipping running and non-archivable chats, and restores them together', async () => {
    mock.chats = [
      chat('stale'),
      chat('idle-2', { lastActiveAt: NOW - DAY }),
      chat('running', { live: 'replying' }),
      chat('working', { runningTotal: 1 }),
      chat('home', { origin: 'home' })
    ]
    const archived = await edit(
      {
        action: 'archiveMany',
        chatIds: ['chat:successor', 'idle-2', 'running', 'working', 'home']
      },
      { manual: true }
    )
    expect(archived.archived).toEqual({
      stale: { at: NOW, activeAt: STALE, by: 'manual' },
      'idle-2': { at: NOW, activeAt: NOW - DAY, by: 'manual' }
    })
    expect(mock.notify).toHaveBeenCalledWith({ botIds: [bot.id], kinds: ['groups'] })
    const restored = await edit(
      { action: 'unarchiveMany', chatIds: ['stale', 'idle-2'] },
      { manual: true }
    )
    expect(restored.archived).toEqual({})
    expect(restored.restored).toEqual({ stale: NOW, 'idle-2': NOW })
  })

  it('refuses archive edits from an agent session', async () => {
    mock.chats = [chat('stale')]
    await expect(
      edit({ action: 'archive', chatId: 'stale' }, { callerSessionId: 'home-session' })
    ).rejects.toThrow('Only the owner archives chats')
  })
})

describe('editChatArchives', () => {
  it('keeps the newest archives within the cap and forgets old restores', () => {
    const archived = Object.fromEntries(
      Array.from({ length: BOT_CHAT_ARCHIVES_MAX + 2 }, (_, index) => [
        `c${index}`,
        { at: index, activeAt: 0, by: 'auto' as const }
      ])
    )
    const next = editChatArchives(
      { archived, restored: { old: NOW - 200 * DAY, fresh: NOW - DAY } },
      { kind: 'auto', idleMs: IDLE, chats: [], current: new Map() },
      NOW
    )
    expect(Object.keys(next.archived)).toHaveLength(BOT_CHAT_ARCHIVES_MAX)
    expect(next.archived.c0).toBeUndefined()
    expect(next.archived[`c${BOT_CHAT_ARCHIVES_MAX + 1}`]).toBeDefined()
    expect(next.restored).toEqual({ fresh: NOW - DAY })
  })
})
