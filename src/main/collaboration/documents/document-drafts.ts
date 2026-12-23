import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  DOCUMENT_PUSH_BYTES,
  DOCUMENT_PUSH_UPDATES,
  type CollaborationDocument
} from '../../../shared/conversations/collaboration-document-wire'
import type {
  CollaborationDocumentLocalInput,
  CollaborationDocumentLocalState,
  CollaborationDocumentLocalUpdate
} from '../../../shared/conversations/collaboration-document-local-wire'
import SyncDatabase from '../../sqlite/sync-database'
import { configureSqliteDefaults } from '../../sqlite/incremental-auto-vacuum'

type Target = CollaborationDocumentLocalInput<'load'>
type PendingRow = { updateId: string; update: string; text: string; batchId: string | null }
const TARGET = 'account_id = ? AND space_id = ? AND document_id = ?'

function key(target: Target): [string, string, string] {
  return [target.accountId, target.spaceId, target.documentId]
}

export class DocumentDrafts {
  private readonly db: SyncDatabase

  private constructor(path: string) {
    this.db = new SyncDatabase(path, { timeout: 5000 })
    configureSqliteDefaults(this.db, path, { synchronous: 'FULL' })
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS document_checkpoint (
        account_id TEXT NOT NULL, space_id TEXT NOT NULL, document_id TEXT NOT NULL,
        checkpoint TEXT NOT NULL, sequence INTEGER NOT NULL,
        PRIMARY KEY (account_id, space_id, document_id)
      );
      CREATE TABLE IF NOT EXISTS document_outbox (
        id INTEGER PRIMARY KEY, account_id TEXT NOT NULL, space_id TEXT NOT NULL, document_id TEXT NOT NULL,
        update_id TEXT NOT NULL, update_wire TEXT NOT NULL, inserted_text TEXT NOT NULL, batch_id TEXT,
        UNIQUE (account_id, space_id, document_id, update_id)
      );
      CREATE INDEX IF NOT EXISTS document_outbox_order
        ON document_outbox (account_id, space_id, document_id, id);
      CREATE TABLE IF NOT EXISTS document_recovery (
        account_id TEXT NOT NULL, space_id TEXT NOT NULL, document_id TEXT NOT NULL,
        PRIMARY KEY (account_id, space_id, document_id)
      );
    `)
    const columns = this.db.prepare('PRAGMA table_info(document_checkpoint)').all()
    if (!columns.some((column) => column.name === 'verified')) {
      this.db.exec('ALTER TABLE document_checkpoint ADD COLUMN verified INTEGER NOT NULL DEFAULT 1')
    }
  }

  static async open(path: string): Promise<DocumentDrafts> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    return new DocumentDrafts(path)
  }

  private transaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private blocked(target: Target): boolean {
    return (
      this.db.prepare(`SELECT 1 FROM document_recovery WHERE ${TARGET}`).get(...key(target)) !==
      undefined
    )
  }

  private pending(target: Target, limit: number): PendingRow[] {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the columns selected are this row, each written as text.
    return this.db
      .prepare(`
      SELECT update_id AS updateId, update_wire AS "update", inserted_text AS text, batch_id AS batchId
      FROM document_outbox WHERE ${TARGET} ORDER BY id LIMIT ?
    `)
      .all(...key(target), limit) as PendingRow[]
  }

  load(target: Target): CollaborationDocumentLocalState {
    const row = this.db
      .prepare(`SELECT checkpoint FROM document_checkpoint WHERE ${TARGET} AND verified = 1`)
      .get(...key(target))
    return {
      checkpoint: typeof row?.checkpoint === 'string' ? JSON.parse(row.checkpoint) : null,
      updates: this.pending(target, -1),
      blocked: this.blocked(target)
    }
  }

  listCached({
    accountId,
    spaceId
  }: CollaborationDocumentLocalInput<'listCached'>): NonNullable<
    CollaborationDocumentLocalState['checkpoint']
  >['document'][] {
    const rows = this.db
      .prepare(`
      SELECT json_extract(checkpoint, '$.document') AS metadata FROM document_checkpoint
      WHERE account_id = ? AND space_id = ? AND verified = 1 ORDER BY json_extract(checkpoint, '$.document.updatedAt') DESC
      LIMIT 100
    `)
      .all(accountId, spaceId)
    return rows.flatMap(({ metadata }) =>
      typeof metadata === 'string' ? [JSON.parse(metadata)] : []
    )
  }

  enqueue(input: CollaborationDocumentLocalInput<'enqueue'>): void {
    const { update } = input
    this.db
      .prepare(`
      INSERT INTO document_outbox (account_id, space_id, document_id, update_id, update_wire, inserted_text)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (account_id, space_id, document_id, update_id) DO NOTHING
    `)
      .run(...key(input), update.updateId, update.update, update.text)
  }

  prepare(target: Target): CollaborationDocumentLocalUpdate[] {
    return this.transaction(() => {
      if (this.blocked(target)) {
        return []
      }
      const pending = this.pending(target, DOCUMENT_PUSH_UPDATES)
      const first = pending[0]
      if (!first) {
        return []
      }
      if (first.batchId) {
        return pending.filter((row) => row.batchId === first.batchId)
      }

      const batch: PendingRow[] = []
      let size = 0
      const assign = this.db.prepare(
        `UPDATE document_outbox SET batch_id = ? WHERE ${TARGET} AND update_id = ?`
      )
      for (const row of pending) {
        size += Math.floor((row.update.length * 3) / 4)
        if (row.batchId || size > DOCUMENT_PUSH_BYTES) {
          break
        }
        assign.run(first.updateId, ...key(target), row.updateId)
        batch.push({ ...row, batchId: first.updateId })
      }
      return batch
    })
  }

  checkpoint(input: CollaborationDocumentLocalInput<'checkpoint'>): void {
    this.transaction(() => {
      if (this.blocked(input)) {
        return
      }
      this.db
        .prepare(`
        INSERT INTO document_checkpoint (account_id, space_id, document_id, checkpoint, sequence)
        VALUES (?, ?, ?, ?, CAST(? AS INTEGER)) ON CONFLICT (account_id, space_id, document_id)
        DO UPDATE SET checkpoint = excluded.checkpoint, sequence = excluded.sequence, verified = 1
        WHERE excluded.sequence >= document_checkpoint.sequence
      `)
        .run(...key(input), JSON.stringify(input.checkpoint), input.checkpoint.sequence)
      const remove = this.db.prepare(
        `DELETE FROM document_outbox WHERE ${TARGET} AND update_id = ?`
      )
      for (const updateId of input.acknowledged) {
        remove.run(...key(input), updateId)
      }
    })
  }

  removeCheckpoint(target: Target): void {
    this.transaction(() => {
      this.db.prepare(`DELETE FROM document_checkpoint WHERE ${TARGET}`).run(...key(target))
      this.db
        .prepare(`
        INSERT INTO document_recovery (account_id, space_id, document_id)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM document_outbox WHERE ${TARGET}) ON CONFLICT DO NOTHING
      `)
        .run(...key(target), ...key(target))
    })
  }

  discard(target: Target): void {
    this.transaction(() => {
      this.db.prepare(`DELETE FROM document_outbox WHERE ${TARGET}`).run(...key(target))
      this.db.prepare(`DELETE FROM document_recovery WHERE ${TARGET}`).run(...key(target))
    })
  }

  // Access notices carry collection names only. Hide closed copies until checked,
  // even if the client goes offline or exits while revalidation is in progress.
  suspendCheckpoints(accountId: string): Target[] {
    return this.transaction(() => {
      this.db
        .prepare('UPDATE document_checkpoint SET verified = 0 WHERE account_id = ?')
        .run(accountId)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the columns selected are a target, stored from validated IDs.
      return this.db
        .prepare(`SELECT account_id AS accountId, space_id AS spaceId, document_id AS documentId
          FROM document_checkpoint WHERE account_id = ?`)
        .all(accountId) as Target[]
    })
  }

  confirmAccess(target: Target, document: CollaborationDocument): void {
    if (!document.permissions.write && this.pending(target, 1).length) {
      this.removeCheckpoint(target)
      return
    }
    this.db
      .prepare(`UPDATE document_checkpoint SET verified = 1,
        checkpoint = json_set(checkpoint, '$.document', json(?))
        WHERE ${TARGET} AND verified = 0`)
      .run(JSON.stringify(document), ...key(target))
  }

  clearAccount(accountId: string): void {
    this.db.prepare('DELETE FROM document_checkpoint WHERE account_id = ?').run(accountId)
  }

  close(): void {
    this.db.close()
  }
}
