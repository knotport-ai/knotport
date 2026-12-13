import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AccountIdSchema } from '../../shared/conversations/people'
import { ContextIndexDb } from '../context-adapters/context-index-db'
import { ChatStore } from '../people/chat/chat-store'
import SyncDatabase from '../sqlite/sync-database'
import type { BotItemBotActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'
import { inProcessBotWork } from './bot-work-ops'
import { BotWorkRecord } from './bot-work-record'
import { BotWorkStore } from './bot-work-store'

const BOT_A: BotItemBotActor = { kind: 'bot', botId: 'bot-a', chatId: 'chat-a' }
const BOT_B: BotItemBotActor = { kind: 'bot', botId: 'bot-b', chatId: 'chat-b' }

describe('bot hard-delete and SQLite incremental auto_vacuum', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function tempFile(name: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'bot-hard-delete-'))
    dirs.push(dir)
    return join(dir, name)
  }

  it('hard-deletes bot items, events, links, active_item_links, and PR watches from bot-items.sqlite', () => {
    const dbPath = tempFile('bot-items.sqlite')
    const store = BotItemsStore.open(dbPath)
    try {
      const itemA = store.add(
        {
          ownerBotId: BOT_A.botId,
          chatId: BOT_A.chatId,
          source: { kind: 'home', title: null },
          title: 'Secret task for bot A',
          status: 'working',
          links: [{ kind: 'pr', ref: 'acme/app#42' }]
        },
        BOT_A
      )
      store.comment(itemA.uid, 'Sensitive comment from bot A', BOT_A)
      store.prWatchArm({
        botId: BOT_A.botId,
        prSubject: 'acme/app#42',
        itemUid: itemA.uid,
        chatId: BOT_A.chatId,
        lastEventId: itemA.eventId ?? 0,
        now: 100
      })

      const itemB = store.add(
        {
          ownerBotId: BOT_B.botId,
          chatId: BOT_B.chatId,
          source: { kind: 'home', title: null },
          title: 'Task for bot B',
          status: 'working',
          links: [{ kind: 'pr', ref: 'acme/app#99' }]
        },
        BOT_B
      )
      store.prWatchArm({
        botId: BOT_B.botId,
        prSubject: 'acme/app#99',
        itemUid: itemB.uid,
        chatId: BOT_B.chatId,
        lastEventId: itemB.eventId ?? 0,
        now: 100
      })

      const deleted = store.deleteBot(BOT_A.botId)
      expect(deleted.items).toBe(1)
      expect(deleted.events).toBeGreaterThanOrEqual(2)
      expect(deleted.links).toBe(1)
      expect(deleted.prWatches).toBe(1)
    } finally {
      store.dispose()
    }

    const raw = new SyncDatabase(dbPath)
    try {
      expect(Number(raw.pragma('auto_vacuum', { simple: true }))).toBe(2)
      expect(raw.prepare('SELECT owner_bot_id FROM items').all()).toEqual([
        { owner_bot_id: BOT_B.botId }
      ])
      expect(
        raw.prepare("SELECT count(*) AS n FROM item_events WHERE data LIKE '%bot A%'").get()
      ).toEqual({ n: 0 })
      expect(raw.prepare('SELECT ref FROM item_links').all()).toEqual([{ ref: 'acme/app#99' }])
      expect(raw.prepare('SELECT ref FROM active_item_links').all()).toEqual([
        { ref: 'acme/app#99' }
      ])
      expect(raw.prepare('SELECT bot_id FROM bot_pr_watches').all()).toEqual([
        { bot_id: BOT_B.botId }
      ])
    } finally {
      raw.close()
    }
  })

  it('hard-deletes open and closed bot_work rows via forgetBot and enables incremental auto_vacuum', async () => {
    const dbPath = tempFile('bot-work.sqlite')
    const store = BotWorkStore.open(dbPath)
    try {
      const openRow = store.bind({
        botId: BOT_A.botId,
        address: { source: 'chat', externalId: 'chat-a' },
        taskId: 'task-a1',
        dispatchId: 'disp-a1',
        host: 'local'
      })
      const closedRow = store.bind({
        botId: BOT_A.botId,
        address: { source: 'slack', externalId: 'T1:C1:1' },
        taskId: 'task-a2',
        dispatchId: 'disp-a2',
        host: 'local'
      })
      expect(openRow).not.toBeNull()
      expect(closedRow).not.toBeNull()
      store.close(closedRow!, 'owner_reset')

      store.bind({
        botId: BOT_B.botId,
        address: { source: 'chat', externalId: 'chat-b' },
        taskId: 'task-b1',
        dispatchId: 'disp-b1',
        host: 'local'
      })

      const record = new BotWorkRecord({
        store: () => inProcessBotWork(() => store),
        workers: async () => new Map(),
        workspaces: () => async () => null,
        conversationTitle: () => null,
        turnAddress: async () => null
      })

      await record.forgetBot(BOT_A.botId)
    } finally {
      store.dispose()
    }

    const raw = new SyncDatabase(dbPath)
    try {
      expect(Number(raw.pragma('auto_vacuum', { simple: true }))).toBe(2)
      expect(raw.prepare('SELECT bot_id, dispatch_id FROM bot_work').all()).toEqual([
        { bot_id: BOT_B.botId, dispatch_id: 'disp-b1' }
      ])
    } finally {
      raw.close()
    }
  })

  it('enables incremental auto_vacuum on ChatStore and ContextIndexDb', async () => {
    const chatPath = tempFile('chat.sqlite')
    const accountId = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
    const chatStore = await ChatStore.open(accountId, chatPath)
    chatStore.close()

    const contextPath = tempFile('context.sqlite')
    const contextDb = new ContextIndexDb(contextPath)
    contextDb.close()

    const rawChat = new SyncDatabase(chatPath)
    const rawContext = new SyncDatabase(contextPath)
    try {
      expect(Number(rawChat.pragma('auto_vacuum', { simple: true }))).toBe(2)
      expect(Number(rawContext.pragma('auto_vacuum', { simple: true }))).toBe(2)
    } finally {
      rawChat.close()
      rawContext.close()
    }
  })
})
