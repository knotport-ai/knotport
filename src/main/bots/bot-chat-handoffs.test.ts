import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../shared/bots/bot-chat-tree'
import { BOT_ITEM_MAIL_ID_PREFIX } from '../../shared/bots/bot-item-note-runs'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { withBotChatActivity, type BotChatActivitySources } from './bot-chat-activity-host'
import { BotItemsStore } from './bot-items-store'
import { makeTestBot } from './bot.test-fixture'

// An owner's Home task (kept under its coordinator run's mailbox) handed to another bot, whose own item
// runs a worker from a chat that isn't its Home.
const lead = makeTestBot({ id: 'lead', name: 'Lead', chatSessionId: 'lead-home' })
const builder = makeTestBot({ id: 'builder', name: 'Builder', chatSessionId: 'builder-home' })
const RUN = 'run_fixture'
const SIDE_CHAT = 'builder-side'

const WORKER: BotChatTreeWorker = {
  key: 'worker-1',
  title: 'Fix the import',
  state: 'running',
  startedAt: 5,
  agent: 'claude',
  dispatchId: 'ctx_fixture'
}

let store: BotItemsStore
let db: OrchestrationDb

function chat(chatId: string, over: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'home',
    live: 'idle',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...over
  }
}

function add(ownerBotId: string, chatId: string, title: string, dispatch?: string) {
  return store.add(
    {
      ownerBotId,
      chatId,
      source: { kind: 'home', title: null },
      title,
      status: 'working',
      links: dispatch ? [{ kind: 'dispatch', ref: dispatch }] : []
    },
    { kind: 'bot', botId: ownerBotId, chatId }
  )
}

function handOff(id: string, record: Record<string, unknown>): void {
  db.db
    .prepare(
      `INSERT INTO messages (id, from_handle, to_handle, type, subject, body)
       VALUES (?, 'knotport_session_id:lead-home', ?, 'handoff', 'Import', 'Please fix')`
    )
    .run(id, `knotport_session_id:${SIDE_CHAT}`)
  db.db
    .prepare(
      `INSERT INTO bot_requests (message_id, root_key, from_bot_id, to_bot_id, purpose, depth, record)
       VALUES (?, 'root', 'lead', 'builder', 'handoff', 0, ?)`
    )
    .run(id, JSON.stringify({ fromBotId: 'lead', toBotId: 'builder', ...record }))
}

const builderChats = [
  chat('builder-home'),
  chat(SIDE_CHAT, { origin: 'side', running: [WORKER], runningTotal: 1 })
]
const sources = (over: Partial<BotChatActivitySources> = {}): BotChatActivitySources => ({
  bots: () => [lead, builder],
  items: () => ({ chatActivityItems: async (botId, now) => store.chatActivityItems(botId, now) }),
  db: () => db,
  groups: () => [],
  peerChats: async () => ({ chats: builderChats }),
  ...over
})
const read = (bot: typeof lead, chats: BotChatTreeChat[], owner = true, over = {}) =>
  withBotChatActivity(
    sources(over),
    bot,
    { workspaceChats: {}, chats },
    { rootOf: (id) => id, hostChatIdOf: (id) => id, owner, viewerAccount: null }
  )

beforeEach(() => {
  store = BotItemsStore.open(':memory:')
  db = new OrchestrationDb(':memory:')
  db.db
    .prepare('INSERT INTO run_coordinator_handles (run_id, terminal_handle) VALUES (?, ?)')
    .run(RUN, 'knotport_session_id:lead-home')
})
afterEach(() => {
  store.dispose()
  db.close()
  vi.restoreAllMocks()
})

it('shows the other bot’s item and its worker under the task it was handed from', async () => {
  const origin = add('lead', `run:${RUN}`, 'Ship the import')
  const held = add('builder', SIDE_CHAT, 'Fix the import', 'ctx_fixture')
  // The sender named no item: only the mail its turn answered says which task this came from.
  handOff('msg_1', {
    routedItem: held.uid,
    answersRequest: `${BOT_ITEM_MAIL_ID_PREFIX}${origin.uid.replaceAll('-', '')}`
  })

  const tasks = (await read(lead, [chat('lead-home')])).chats[0]?.tasks
  expect(tasks).toHaveLength(1)
  expect(tasks?.[0]).toMatchObject({
    uid: origin.uid,
    handoffs: [
      {
        bot: { kind: 'bot', botId: 'builder', name: 'Builder' },
        task: { uid: held.uid, title: 'Fix the import', state: { kind: 'working' } },
        workers: [{ key: 'worker-1', state: 'running' }]
      }
    ]
  })
  expect(tasks?.[0]?.from).toBeUndefined()
})

it('names the sending bot on the receiving bot’s own task', async () => {
  const origin = add('lead', 'lead-home', 'Ship the import')
  const held = add('builder', SIDE_CHAT, 'Fix the import', 'ctx_fixture')
  handOff('msg_1', { routedItem: held.uid, senderItem: origin.uid })
  const side = (await read(builder, builderChats)).chats.find((c) => c.chatId === SIDE_CHAT)
  expect(side?.tasks?.[0]).toMatchObject({
    uid: held.uid,
    workerKeys: ['worker-1'],
    from: { botId: 'lead', name: 'Lead' }
  })
})

it('never takes the recipient’s item for the asker’s own', async () => {
  const origin = add('lead', 'lead-home', 'Ship the import')
  const held = add('builder', SIDE_CHAT, 'Fix the import')
  handOff('msg_1', { routedItem: held.uid })
  const [task] = (await read(lead, [chat('lead-home')])).chats[0]?.tasks ?? []
  expect(task?.uid).toBe(origin.uid)
  expect(task?.handoffs).toBeUndefined()
})

it('keeps the item when the other bot’s chats cannot be read, and drops it once closed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const origin = add('lead', 'lead-home', 'Ship the import')
  const held = add('builder', SIDE_CHAT, 'Fix the import', 'ctx_fixture')
  handOff('msg_1', { routedItem: held.uid, senderItem: origin.uid })
  const failing = { peerChats: () => Promise.reject(new Error('unreadable')) }
  const open = await read(lead, [chat('lead-home')], true, failing)
  expect(open.chats[0]?.tasks?.[0]?.handoffs).toMatchObject([
    { task: { uid: held.uid }, workers: [] }
  ])
  store.close(held.uid, 'canceled', 'Dropped', { kind: 'bot', botId: 'builder', chatId: SIDE_CHAT })
  const closed = await read(lead, [chat('lead-home')])
  expect(closed.chats[0]?.tasks?.[0]?.handoffs).toBeUndefined()
})

it('shows neither side to anyone but the owner', async () => {
  const origin = add('lead', 'lead-home', 'Ship the import')
  const held = add('builder', SIDE_CHAT, 'Fix the import', 'ctx_fixture')
  handOff('msg_1', { routedItem: held.uid, senderItem: origin.uid })
  const seen = JSON.stringify([
    await read(lead, [chat('lead-home')], false),
    await read(builder, builderChats, false)
  ])
  expect(seen).not.toContain('handoffs')
  expect(seen).not.toContain('"from"')
})
