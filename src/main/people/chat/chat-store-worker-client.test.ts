import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot, MessageSnapshot } from '../../../shared/conversations/chat-wire'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import type { WorkerRequestTransport } from '../../worker-threads/worker-thread-transport'
import { ChatService } from './chat-service'
import { ChatStore } from './chat-store'
import { ChatStoreWorkerClient } from './chat-store-worker-client'
import type { ChatStoreWorkerRequest } from './chat-store-worker-protocol'
import { chatSyncClient } from './chat-sync-client'
import {
  closeAllChatWorkerStores,
  handleChatStoreWorkerRequest
} from './people-chat-store-worker-entry'

const OWNER = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const DM_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef1')
const CLIENT_MSG_ID = ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef2')

function createSeededDb(dir: string): string {
  const dbPath = join(dir, 'chat.sqlite')
  const store = new ChatStore(OWNER, dbPath)
  const members: ConversationSnapshot['members'] = [
    {
      account_id: OWNER,
      display_name: 'Owner',
      avatar_url: null,
      role: 'owner',
      membership_state: 'active',
      version: 1,
      last_delivered_sequence: 1,
      last_read_sequence: 1,
      read_outbox_sequence: 1,
      joined_at: '2026-12-08T10:00:00.000Z',
      left_at: null
    },
    {
      account_id: PEER,
      display_name: 'Peer',
      avatar_url: null,
      role: 'member',
      membership_state: 'active',
      version: 1,
      last_delivered_sequence: 1,
      last_read_sequence: 1,
      read_outbox_sequence: 0,
      joined_at: '2026-12-08T10:00:00.000Z',
      left_at: null
    }
  ]
  const dm: ConversationSnapshot = {
    id: DM_ID,
    kind: 'direct',
    version: 1,
    created_by_account_id: OWNER,
    origin: 'native',
    latest_message_sequence: 1,
    created_at: '2026-12-08T10:00:00.000Z',
    updated_at: '2026-12-08T10:00:00.000Z',
    members,
    preferences: {
      conversation_id: DM_ID,
      account_id: OWNER,
      version: 1,
      pinned_at: null,
      marked_unread_at: null,
      muted_until: null
    }
  }
  const group: ConversationSnapshot = {
    id: GROUP_ID,
    kind: 'group',
    group_title: 'Launch Crew',
    speaking_mode: 'when_mentioned',
    version: 1,
    created_by_account_id: OWNER,
    origin: 'native',
    latest_message_sequence: 0,
    created_at: '2026-12-08T10:00:00.000Z',
    updated_at: '2026-12-08T10:00:00.000Z',
    members,
    bot_members: [],
    preferences: {
      conversation_id: GROUP_ID,
      account_id: OWNER,
      version: 1,
      pinned_at: null,
      marked_unread_at: null,
      muted_until: null
    }
  }
  const msg: MessageSnapshot = {
    id: MSG_ID,
    client_message_id: CLIENT_MSG_ID,
    conversation_id: DM_ID,
    conversation_sequence: 1,
    sender_account_id: PEER,
    kind: 'text',
    body: 'Hello after recovery',
    body_format: 'plain',
    reply_to_message_id: null,
    version: 1,
    created_at: '2026-12-08T10:00:00.000Z',
    edited_at: null,
    deleted_at: null
  }
  store.applyBootstrap({
    protocol_version: 2,
    conversations: [dm, group],
    latest_messages: [msg],
    next_cursor: 'cur_1',
    last_stream_seq: 1,
    server_time: '2026-12-08T10:00:00.000Z'
  })
  store.applyHistoryPage(DM_ID, [msg], false, null)
  store.close()
  return dbPath
}

function createHangingThenHealthyFactory(): () => WorkerRequestTransport {
  const healthy = inProcessWorker(handleChatStoreWorkerRequest).factory
  let spawns = 0
  return () => {
    spawns += 1
    if (spawns > 1) {
      return healthy()
    }
    const emitter = new EventEmitter()
    let terminated = false
    const transport: WorkerRequestTransport = {
      postMessage(_message: ChatStoreWorkerRequest): void {
        // Drop the first worker's messages so the request hits the timeout path.
      },
      terminate: async () => {
        if (terminated) {
          return 0
        }
        terminated = true
        await new Promise((resolve) => setTimeout(resolve, 15))
        emitter.emit('exit', 0)
        return 0
      },
      on: (event, listener) => {
        emitter.on(event, listener)
      },
      off: (event, listener) => {
        emitter.off(event, listener)
      },
      removeAllListeners: () => {
        emitter.removeAllListeners()
      },
      unref: () => {}
    }
    return transport
  }
}

describe('ChatStoreWorkerClient timeout recovery', () => {
  const dirs: string[] = []
  const disposers: (() => void)[] = []

  afterEach(() => {
    for (const dispose of disposers.splice(0)) {
      dispose()
    }
    closeAllChatWorkerStores()
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('retries open after an initial worker timeout and hydrates DMs, groups, and history', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-chat-worker-recover-'))
    dirs.push(dir)
    const dbPath = createSeededDb(dir)

    const workerClient = new ChatStoreWorkerClient(createHangingThenHealthyFactory(), 40)
    disposers.push(() => workerClient.dispose())

    const session = workerClient.open(OWNER, dbPath)
    await expect(session.ready()).rejects.toThrow('people chat store worker timed out after 40ms')

    // Subsequent call must wait for worker retirement, retry open, and hydrate both DMs and groups.
    const page = await session.readHistoryPage(DM_ID)
    expect(page?.view.messages.map((m) => m.body)).toEqual(['Hello after recovery'])
    expect(session.listConversationsByPeer()[PEER]?.id).toBe(DM_ID)
    expect(session.listGroups().map((g) => g.title)).toEqual(['Launch Crew'])

    await session.close()
  })

  it('recovers ChatService hydration after an initial startup worker timeout without unhandled rejections', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-chat-service-recover-'))
    dirs.push(dir)
    const dbPath = createSeededDb(dir)

    const workerClient = new ChatStoreWorkerClient(createHangingThenHealthyFactory(), 40)
    disposers.push(() => workerClient.dispose())

    const emitted: string[][] = []
    const client = chatSyncClient(async () => {
      throw new Error('offline')
    })

    const service = new ChatService({
      client,
      account: () => OWNER,
      withAuth: async (call) => ({
        status: 'ok',
        value: await call({ baseUrl: 'http://127.0.0.1:27081', accessToken: 'tok' })
      }),
      openStore: (acct) => workerClient.open(acct, dbPath),
      onChanged: (event) => {
        if (event.touchedConversationIds.length > 0) {
          emitted.push(event.touchedConversationIds)
        }
      },
      pollMs: 60
    })
    disposers.push(() => service.close())
    service.accountChanged()

    await vi.waitFor(
      () => {
        const snap = service.snapshot()
        expect(snap.status).toBe('ready')
        if (snap.status !== 'ready') {
          return
        }
        expect(snap.conversationsByPeer[PEER]?.id).toBe(DM_ID)
        expect((snap.groups ?? []).map((g) => g.title)).toEqual(['Launch Crew'])
      },
      { timeout: 3_000, interval: 20 }
    )

    expect(emitted.some((ids) => ids.includes(DM_ID) && ids.includes(GROUP_ID))).toBe(true)
    const history = await service.history(DM_ID)
    expect(history.ok && history.value.messages[0]?.body).toBe('Hello after recovery')
  })
})
