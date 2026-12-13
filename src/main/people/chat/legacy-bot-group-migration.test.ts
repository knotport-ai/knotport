import { describe, expect, it } from 'vitest'
import { AccountIdSchema } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema
} from '../../../shared/conversations/chat-view'
import SyncDatabase from '../../sqlite/sync-database'
import { ChatStore } from './chat-store'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import {
  extractLegacyMainRoomMessages,
  migrateLegacyBotGroupOnce,
  type LegacyBotGroupRecord
} from './legacy-bot-group-migration'

const SHU = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const LIN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const BOT_ID = BotIdSchema.parse('bot_remember_anything')

describe('chat-store v2 & legacy bot_groups migration', () => {
  it('migrates a v1 database to v2 preserving existing direct conversations', () => {
    const db = new SyncDatabase(':memory:')
    db.pragma('user_version = 1')
    db.exec(`
      CREATE TABLE sync_head (account TEXT PRIMARY KEY, cursor TEXT NOT NULL, stream_seq INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE conversation (
        id TEXT PRIMARY KEY,
        peer_account_id TEXT NOT NULL UNIQUE,
        peer_active INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        last_seq INTEGER NOT NULL DEFAULT 0,
        delivered_seq INTEGER NOT NULL DEFAULT 0,
        read_seq INTEGER NOT NULL DEFAULT 0,
        acked_delivered_seq INTEGER NOT NULL DEFAULT 0,
        acked_read_seq INTEGER NOT NULL DEFAULT 0,
        peer_delivered_seq INTEGER NOT NULL DEFAULT 0,
        peer_read_seq INTEGER NOT NULL DEFAULT 0,
        read_outbox_seq INTEGER NOT NULL DEFAULT 0,
        history_floor_seq INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE message (
        conv_id TEXT NOT NULL,
        client_id TEXT PRIMARY KEY,
        server_id TEXT,
        server_seq INTEGER,
        local_order INTEGER NOT NULL,
        sender TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        state TEXT NOT NULL,
        failure_reason TEXT
      );
      CREATE TABLE outbox (
        client_id TEXT PRIMARY KEY,
        conv_id TEXT NOT NULL,
        local_order INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
      INSERT INTO conversation (id, peer_account_id, updated_at)
      VALUES ('0193a600-1122-7000-8abc-001122334455', '${LIN}', '2026-12-07T10:00:00Z');
    `)
    db.close()

    const store = new ChatStore(SHU, ':memory:')
    const groupConvId = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
    const created = store.createPendingGroup({
      conversationId: groupConvId,
      clientOperationId: '6f9619ff-8b86-d011-b42d-00c04fc964ff',
      title: 'Offline launch room',
      speakingMode: 'when_mentioned',
      origin: 'native',
      folderWorkspaceId: null,
      sidebarOrder: 0,
      memberAccountIds: [],
      botMembers: [
        {
          botId: BOT_ID,
          displayName: 'Remember anything',
          agentKind: 'claude',
          avatarSeed: 'seed-1',
          sessionId: 'sess_1'
        }
      ],
      createdAt: '2026-12-07T22:00:00.000Z',
      payloadJson: '{}'
    })
    expect(created.syncState).toBe('pending_create')
    expect(created.botMembers).toHaveLength(1)
    expect(store.listGroups()).toHaveLength(1)

    // Outbox heads stay held behind pending_create until server acks group creation.
    store.enqueueOutboxMessage({
      conversationId: groupConvId,
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440001'),
      body: 'Queued while offline',
      createdAt: '2026-12-07T22:00:01.000Z'
    })
    expect(store.listOutboxHeads()).toHaveLength(0)
    expect(store.listGroupCreateOutbox()).toHaveLength(1)

    // Leaving drops local synced copy completely.
    expect(store.deleteLocalConversation(groupConvId)).toBe(true)
    expect(store.listGroups()).toHaveLength(0)
    store.close()
  })

  it('migrates legacy bot_groups once with main-room posts and final replies only', async () => {
    const legacy: LegacyBotGroupRecord = {
      id: 'legacy_grp_1',
      name: 'Release bots',
      folderWorkspaceId: 'fw_legacy_1',
      sidebarOrder: 2,
      speaking: 'when_mentioned',
      members: [
        {
          botId: BOT_ID,
          sessionId: 'sess_legacy_bot',
          displayName: 'Remember anything',
          agentKind: 'claude'
        }
      ],
      messages: [
        {
          id: 'm1',
          authorKind: 'owner',
          text: 'Prepare release notes',
          createdAt: Date.parse('2026-12-01T10:00:00.000Z'),
          turns: [
            {
              operationId: 'op_1',
              botId: BOT_ID,
              finalProseText: 'Drafted 3 bullet points.',
              createdAt: Date.parse('2026-12-01T10:00:05.000Z')
            },
            {
              operationId: 'op_revoked',
              botId: BOT_ID,
              finalProseText: 'Should be skipped',
              revoked: true
            }
          ]
        },
        {
          id: 'm_thread',
          threadId: 'thread_1',
          authorKind: 'owner',
          text: 'Side thread message must be omitted',
          createdAt: Date.parse('2026-12-01T10:05:00.000Z'),
          turns: []
        }
      ]
    }

    const extracted = extractLegacyMainRoomMessages(legacy.id, legacy.messages)
    expect(extracted).toHaveLength(2)
    expect(extracted[0]?.senderKind).toBe('person')
    expect(extracted[1]?.senderKind).toBe('bot')
    expect(extracted[1]?.body).toBe('Drafted 3 bullet points.')

    const session = inProcessChatStoreSession(SHU, ':memory:')
    const first = await migrateLegacyBotGroupOnce({
      accountId: SHU,
      legacyGroup: legacy,
      store: session,
      client: null,
      withAuth: null,
      now: () => Date.parse('2026-12-07T22:00:00.000Z')
    })
    expect(first.alreadyMigrated).toBe(false)
    expect(first.importedCount).toBe(2)
    expect(session.listGroups()).toHaveLength(1)
    expect(session.listGroups()[0]?.origin).toBe('imported')

    // Second run is strictly idempotent with zero duplicates.
    const second = await migrateLegacyBotGroupOnce({
      accountId: SHU,
      legacyGroup: legacy,
      store: session,
      client: null,
      withAuth: null
    })
    expect(second.alreadyMigrated).toBe(true)
    expect(second.conversationId).toBe(first.conversationId)
    expect(session.listGroups()).toHaveLength(1)
    await session.close()
  })
})
