import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { BotChatHostChat } from '../../shared/bots/bot-chat-tree-model'
import type { ChatGroupArchiveResult, ChatTopics } from '../../shared/bots/bot-chat-topics'
import { BOT_CHAT_TOPIC_METHODS } from '../runtime/rpc/methods/bots-chat-topics'
import type { RpcContext } from '../runtime/rpc/core'

const DAY = 24 * 60 * 60 * 1000
const NOW = 400 * DAY
const STALE = NOW - 10 * DAY

const mock = vi.hoisted(() => {
  const chats: BotChatHostChat[] = []
  return { directory: '', notify: vi.fn(), chats }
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
    tree: { chats: mock.chats },
    rootOf: (id: string) => (id === 'successor' ? 'paper' : id)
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
    botItems: { existingStore: async () => null }
  }
} as unknown as RpcContext
const write = BOT_CHAT_TOPIC_METHODS.find((m) => m.name === 'bots.chats.group.write')!
const list = BOT_CHAT_TOPIC_METHODS.find((m) => m.name === 'bots.chats.group.list')!

function edit<T = ChatTopics>(change: unknown, extra: Record<string, unknown> = {}): Promise<T> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: group archive writes answer with `ChatGroupArchiveResult`, every other write with `ChatTopics`.
  return write.handler(
    write.params.parse({ botId: bot.id, change, ...extra }),
    context
  ) as Promise<T>
}
const manual = <T = ChatTopics>(change: unknown) => edit<T>(change, { manual: true })
const reload = () => list.handler(list.params.parse({ botId: bot.id }), context)

/** Research holds paper (idle), notes (archived before), pinned and busy; Trips holds trip. */
async function seed(): Promise<{ research: string; trips: string }> {
  mock.chats = [
    chat('paper'),
    chat('notes'),
    chat('pinned'),
    chat('busy', { live: 'replying' }),
    chat('trip'),
    chat('loose'),
    chat('home', { origin: 'home' })
  ]
  await manual({ action: 'create', name: 'Research' })
  const created = await manual({ action: 'create', name: 'Trips' })
  const research = created.groups.find((g) => g.name === 'Research')!.id
  const trips = created.groups.find((g) => g.name === 'Trips')!.id
  for (const chatId of ['paper', 'notes', 'pinned', 'busy']) {
    await manual({ action: 'assign', chatId, groupId: research })
  }
  await manual({ action: 'assign', chatId: 'trip', groupId: trips })
  vi.setSystemTime(NOW - DAY)
  await manual({ action: 'archive', chatId: 'notes' })
  vi.setSystemTime(NOW)
  return { research, trips }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  mock.directory = mkdtempSync(join(tmpdir(), 'chat-group-archive-'))
  mock.notify.mockClear()
  mock.chats = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(mock.directory, { recursive: true, force: true })
})

describe('bots.chats.group.write archiveGroup', () => {
  it('archives the group itself with its idle chats in one write and names exactly those chats', async () => {
    const { research } = await seed()
    const before = await reload()
    const result = await manual<ChatGroupArchiveResult>({
      action: 'archiveGroup',
      id: research,
      chatIds: ['chat:successor', 'notes', 'busy'],
      keep: ['pinned']
    })
    expect(result.chatIds).toEqual(['paper'])
    expect(result.revision).toBe(before.revision + 1)
    expect(mock.notify).toHaveBeenCalledWith({ botIds: [bot.id], kinds: ['groups'] })
    // Persisted on the group, across a reload; the busy chat the host refused is kept like the pin.
    const reloaded = await reload()
    const group = reloaded.groups.find((g) => g.id === research)!
    expect(group.archivedAt).toBe(NOW)
    expect(group.archiveKept).toEqual(['pinned', 'busy'])
    expect(reloaded.groupArchive).toBe(true)
    expect(reloaded.archived?.paper).toEqual({ at: NOW, activeAt: STALE, by: 'manual' })
    // The chat archived before keeps its own archive time; every chat keeps its group.
    expect(reloaded.archived?.notes?.at).toBe(NOW - DAY)
    for (const chatId of ['paper', 'notes', 'pinned', 'busy']) {
      expect(reloaded.assignments[chatId]?.groupId).toBe(research)
    }
  })

  it('archives an empty named group, which has no chats to take', async () => {
    mock.chats = [chat('loose')]
    const created = await manual({ action: 'create', name: 'Leftover' })
    const id = created.groups[0]!.id
    const result = await manual<ChatGroupArchiveResult>({
      action: 'archiveGroup',
      id,
      chatIds: [],
      keep: []
    })
    expect(result.chatIds).toEqual([])
    expect((await reload()).groups[0]?.archivedAt).toBe(NOW)
    await expect(
      manual({ action: 'archiveGroup', id: 'missing', chatIds: [], keep: [] })
    ).rejects.toThrow('Unknown chat group')
  })

  it('undoes exactly: the group and the chats that write took, never a chat archived before', async () => {
    const { research } = await seed()
    const archived = await manual<ChatGroupArchiveResult>({
      action: 'archiveGroup',
      id: research,
      chatIds: ['paper', 'notes'],
      keep: ['pinned']
    })
    const undone = await manual<ChatGroupArchiveResult>({
      action: 'unarchiveGroup',
      id: research,
      chatIds: archived.chatIds
    })
    expect(undone.chatIds).toEqual(['paper'])
    const group = undone.groups.find((g) => g.id === research)!
    expect(group.archivedAt).toBeUndefined()
    expect(group.archiveKept).toBeUndefined()
    expect(Object.keys(undone.archived ?? {})).toEqual(['notes'])
  })

  it('restores a group from History with every archived chat in it', async () => {
    const { research } = await seed()
    await manual({ action: 'archiveGroup', id: research, chatIds: ['paper'], keep: [] })
    const restored = await manual<ChatGroupArchiveResult>({
      action: 'unarchiveGroup',
      id: research
    })
    expect(restored.chatIds.toSorted()).toEqual(['notes', 'paper'])
    expect(restored.archived).toEqual({})
    expect(restored.restored).toEqual({ notes: NOW, paper: NOW })
    expect(restored.groups.find((g) => g.id === research)?.archivedAt).toBeUndefined()
  })

  it('archives and undoes Ungrouped, which keeps no state of its own', async () => {
    const { research } = await seed()
    const archived = await manual<ChatGroupArchiveResult>({
      action: 'archiveGroup',
      id: null,
      chatIds: ['loose', 'paper'],
      keep: []
    })
    // A chat of a named group is not Ungrouped's to take.
    expect(archived.chatIds).toEqual(['loose'])
    expect(archived.groups.every((g) => g.archivedAt === undefined)).toBe(true)
    const undone = await manual<ChatGroupArchiveResult>({
      action: 'unarchiveGroup',
      id: null,
      chatIds: archived.chatIds
    })
    expect(undone.chatIds).toEqual(['loose'])
    expect(Object.keys(undone.archived ?? {})).toEqual(['notes'])
    expect(undone.groups.find((g) => g.id === research)?.archivedAt).toBeUndefined()
  })

  it('refuses group archive edits from an agent session', async () => {
    const { research } = await seed()
    await expect(
      edit(
        { action: 'archiveGroup', id: research, chatIds: [], keep: [] },
        { callerSessionId: 'home-session' }
      )
    ).rejects.toThrow('Only the owner archives chats')
  })
})

describe('an archived group comes back with its chats', () => {
  it('when one of its chats is restored, in the same write', async () => {
    const { research } = await seed()
    await manual({ action: 'archiveGroup', id: research, chatIds: ['paper'], keep: ['pinned'] })
    const restored = await manual({ action: 'unarchive', chatId: 'paper' })
    expect(restored.groups.find((g) => g.id === research)?.archivedAt).toBeUndefined()
    expect(restored.archived?.notes).toBeDefined()
  })

  it('when an automatic pass finds new activity in one of its chats', async () => {
    const { research } = await seed()
    await manual({ action: 'archiveGroup', id: research, chatIds: ['paper'], keep: [] })
    mock.chats = mock.chats.map((entry) =>
      entry.chatId === 'paper' ? { ...entry, lastActiveAt: NOW - 1000 } : entry
    )
    const result = await edit({
      action: 'autoArchive',
      idleMs: 7 * DAY,
      chats: [{ chatId: 'trip', activeAt: STALE }]
    })
    expect(result.archived?.paper).toBeUndefined()
    expect(result.groups.find((g) => g.id === research)?.archivedAt).toBeUndefined()
  })

  it('when the owner moves a chat into it, while an agent never routes one there', async () => {
    const { research } = await seed()
    await manual({ action: 'archiveGroup', id: research, chatIds: ['paper'], keep: [] })
    const agent = await edit({
      action: 'apply',
      groups: [],
      assignments: [{ chatId: 'loose', groupId: research }]
    })
    expect(agent.assignments.loose).toBeUndefined()
    expect(agent.groups.find((g) => g.id === research)?.archivedAt).toBe(NOW)
    const moved = await manual({ action: 'assign', chatId: 'loose', groupId: research })
    expect(moved.assignments.loose?.groupId).toBe(research)
    expect(moved.groups.find((g) => g.id === research)?.archivedAt).toBeUndefined()
  })

  it('when the owner creates a group of the same name again', async () => {
    const { research } = await seed()
    await manual({ action: 'archiveGroup', id: research, chatIds: ['paper'], keep: [] })
    const created = await manual({ action: 'create', name: 'research' })
    expect(created.groups.filter((g) => g.name.toLowerCase() === 'research')).toHaveLength(1)
    expect(created.groups.find((g) => g.id === research)?.archivedAt).toBeUndefined()
  })
})
