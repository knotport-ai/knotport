import { describe, expect, it } from 'vitest'
import SyncDatabase from '../../../../sqlite/sync-database'
import { migrateV56 } from './migrate-v56'
import type { OrchestrationDb } from '../orchestration-db'

function createV55BotRequestsDb(): SyncDatabase {
  const db = new SyncDatabase(':memory:')
  db.exec(`
    CREATE TABLE bot_requests (
      message_id  TEXT PRIMARY KEY,
      root_key    TEXT NOT NULL,
      from_bot_id TEXT,
      to_bot_id   TEXT NOT NULL,
      purpose     TEXT NOT NULL CHECK(purpose IN ('status', 'handoff', 'question')),
      depth       INTEGER NOT NULL,
      record      TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      send_key    TEXT
    );
    INSERT INTO bot_requests (message_id, root_key, from_bot_id, to_bot_id, purpose, depth, record, send_key)
    VALUES ('msg-1', 'root-1', 'bot-a', 'bot-b', 'handoff', 0, '{}', 'key-1');
  `)
  return db
}

describe('migrateV56', () => {
  it('preserves existing bot_requests rows, allows person targets, and enforces XOR target check', () => {
    const db = createV55BotRequestsDb()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: migrateV56 only reads `this.db` from OrchestrationDb.
    const fakeOrch = { db } as unknown as OrchestrationDb

    migrateV56.call(fakeOrch, 55)

    // Existing Bot-to-Bot row preserved with NULL account/delegation columns
    const existing = db.prepare('SELECT * FROM bot_requests WHERE message_id = ?').get('msg-1')
    expect(existing).toMatchObject({
      message_id: 'msg-1',
      from_bot_id: 'bot-a',
      from_account_id: null,
      to_bot_id: 'bot-b',
      to_account_id: null,
      delegation_id: null,
      purpose: 'handoff'
    })

    // Bot -> Person delegation row succeeds with to_bot_id = NULL and to_account_id set
    db.prepare(
      `INSERT INTO bot_requests
         (message_id, root_key, from_bot_id, from_account_id, to_bot_id, to_account_id, delegation_id, purpose, depth, record)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('msg-2', 'root-2', 'bot-a', 'acct-shu', null, 'acct-lin', 'del-1', 'question', 0, '{}')

    const personRow = db.prepare('SELECT * FROM bot_requests WHERE delegation_id = ?').get('del-1')
    expect(personRow).toMatchObject({
      message_id: 'msg-2',
      to_bot_id: null,
      to_account_id: 'acct-lin',
      delegation_id: 'del-1'
    })

    // Both NULL rejected by CHECK constraint
    expect(() =>
      db
        .prepare(
          `INSERT INTO bot_requests
             (message_id, root_key, from_bot_id, to_bot_id, to_account_id, purpose, depth, record)
           VALUES ('msg-3', 'root-3', 'bot-a', NULL, NULL, 'handoff', 0, '{}')`
        )
        .run()
    ).toThrow()

    // Both non-NULL rejected by CHECK constraint
    expect(() =>
      db
        .prepare(
          `INSERT INTO bot_requests
             (message_id, root_key, from_bot_id, to_bot_id, to_account_id, purpose, depth, record)
           VALUES ('msg-4', 'root-4', 'bot-a', 'bot-b', 'acct-lin', 'handoff', 0, '{}')`
        )
        .run()
    ).toThrow()

    // Idempotent when re-run
    migrateV56.call(fakeOrch, 55)
    db.close()
  })
})
