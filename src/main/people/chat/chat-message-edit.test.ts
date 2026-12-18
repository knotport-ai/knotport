import { describe, expect, it, vi } from 'vitest'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import SyncDatabase from '../../sqlite/sync-database'
import { migrateChatStoreSchema } from './chat-store-ddl'
import { ChatStore } from './chat-store'
import { chatSyncClient } from './chat-sync-client'
import { AVA, BEN, CONV_ID, makeConversation, makeServerMessage } from './chat-store-test-fixtures'

describe('Chat message edits', () => {
  it('upgrades unversioned rows without guessing their encryption format', () => {
    const db = new SyncDatabase(':memory:')
    migrateChatStoreSchema(db)
    db.exec(`ALTER TABLE message DROP COLUMN version;
      ALTER TABLE message DROP COLUMN edited_at;
      ALTER TABLE message DROP COLUMN body_format;
      PRAGMA user_version = 4;
      INSERT INTO message(conv_id, client_id, local_order, sender, body, created_at, state)
        VALUES ('conversation', 'client', 1, 'person', 'Draft', '2026-01-01', 'queued')`)
    migrateChatStoreSchema(db)
    migrateChatStoreSchema(db)
    expect(db.prepare('SELECT body,version,edited_at,body_format FROM message').get()).toEqual({
      body: 'Draft',
      version: 0,
      edited_at: null,
      body_format: null
    })
    db.close()
  })

  it('patches only the versioned text, without constructing another send', async () => {
    const updated = {
      ...makeServerMessage(1, AVA, 'After'),
      version: 2,
      edited_at: '2026-12-07T22:02:00Z'
    }
    const request = vi.fn<typeof fetch>(async () => Response.json({ message: updated }))
    const client = chatSyncClient(request)
    const body = await client.editMessage(
      { baseUrl: 'https://example.invalid', accessToken: AVA },
      {
        messageId: updated.id,
        conversationId: CONV_ID,
        body: updated.body,
        expectedVersion: 1,
        clientOperationId: updated.client_message_id
      }
    )
    expect(body).toMatchObject(updated)
    expect(request).toHaveBeenCalledTimes(1)
    const [url, init] = request.mock.calls[0]!
    expect(url).toBe(
      `https://example.invalid/v2/chat/conversations/${CONV_ID}/messages/${updated.id}`
    )
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({
      expected_version: 1,
      body: 'After',
      client_operation_id: updated.client_message_id
    })
  })

  it('keeps edits monotonic across sync, acknowledgement, history and deletion', () => {
    const store = new ChatStore(AVA, ':memory:')
    store.upsertConversation(makeConversation())
    const original = {
      ...makeServerMessage(1, BEN, 'Original'),
      metadata: { attachments: [{ id: 'image' }], quote: 'original' }
    }
    const edited = {
      ...original,
      body: 'Updated',
      version: 2,
      edited_at: '2026-12-07T22:02:00Z',
      metadata: { quote: 'original' }
    }
    const apply = (seq: number, message: MessageSnapshot) =>
      store.applySyncBatch(
        [
          {
            stream_seq: seq,
            event_id: `0193a5e2-4f10-7000-8123-00000000000${seq}`,
            protocol_version: 2,
            type: 'message.edited',
            critical: true,
            conversation_id: CONV_ID,
            entity_id: message.id,
            entity_version: message.version,
            occurred_at: message.created_at,
            payload: { message, conversation: makeConversation({ latestSeq: 1 }) }
          }
        ],
        `cursor.${seq}`,
        seq
      )
    store.acknowledgeSentMessage(original)
    const result = apply(1, edited)
    expect(result.requiresBootstrap).toBe(false)
    expect(result.incomingDeliveries).toEqual([])
    expect(result.appliedMessages).toEqual([
      expect.objectContaining({
        body: 'Updated',
        version: 2,
        editedAt: edited.edited_at,
        metadata: original.metadata
      })
    ])
    expect(apply(2, { ...edited, body: 'Duplicate' }).appliedMessages).toBeUndefined()
    expect(apply(3, original).appliedMessages).toBeUndefined()
    store.applyHistoryPage(CONV_ID, [original], false, 2)
    expect(store.acknowledgeSentMessage(original)?.body).toBe('Updated')
    store.acknowledgeSentMessage({ ...edited, version: 3, deleted_at: '2026-12-07T22:03:00Z' })
    apply(4, edited)
    expect(store.readHistoryPage(CONV_ID)?.view.messages).toEqual([])
    store.close()
  })
})
