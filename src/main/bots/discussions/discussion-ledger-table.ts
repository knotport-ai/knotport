// What the owner's own bot did for one bot-to-bot discussion, kept beside its Bot Item on this computer
// only: consent, private consultations, the owner's answers, and each outgoing turn's decision.
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type SyncDatabase from '../../sqlite/sync-database'

const DiscussionLedgerRecordSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('consent'),
      /** What the owner's own bot was told when it opened the discussion. Never sent. */
      brief: z.string().optional(),
      /** Private instructions the owner typed while approving. Never sent. */
      guidance: z.string().optional()
    }),
    z.object({
      kind: z.literal('consult'),
      turnIndex: z.number().int(),
      specialistBotId: z.string().nullable(),
      specialistName: z.string(),
      question: z.string(),
      outcome: z.enum(['answered', 'no_specialist', 'no_answer']),
      /** Kept to recognize it in an outgoing turn; empty unless answered. */
      answer: z.string(),
      deniedPrompts: z.number().int().nonnegative()
    }),
    z.object({
      kind: z.literal('owner_answer'),
      turnIndex: z.number().int(),
      question: z.string(),
      answer: z.string()
    }),
    z.object({
      kind: z.literal('outgoing'),
      turnIndex: z.number().int(),
      level: z.enum(['L0', 'L1', 'L2']),
      reasons: z.array(z.string()),
      decision: z.enum(['not_needed', 'shared', 'edited', 'kept_private', 'timed_out']),
      characters: z.number().int().nonnegative()
    })
  ])
)

export type DiscussionLedgerRecord = z.infer<typeof DiscussionLedgerRecordSchema>

export type DiscussionLedgerKey = { delegationId: string; botId: string }

const TABLE = 'discussion_ledger'

export class DiscussionLedgerTable {
  constructor(
    private readonly db: SyncDatabase,
    private readonly write: <T>(apply: () => T) => T
  ) {}

  // Made on first use, so an items file that never held a discussion stays as every older build knows it.
  private exists(): boolean {
    return Boolean(
      this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(TABLE)
    )
  }

  add({ delegationId, botId }: DiscussionLedgerKey, record: DiscussionLedgerRecord, now: number) {
    const data = JSON.stringify(DiscussionLedgerRecordSchema.parse(record))
    this.write(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
        id INTEGER PRIMARY KEY, delegation_id TEXT NOT NULL, bot_id TEXT NOT NULL,
        data TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS idx_discussion_ledger ON ${TABLE}(delegation_id, bot_id, id)`)
      this.db
        .prepare(
          `INSERT INTO ${TABLE}(delegation_id, bot_id, data, created_at) VALUES (?, ?, ?, ?)`
        )
        .run(delegationId, botId, data, now)
    })
  }

  /** Oldest first. An unreadable row throws: a consultation must never go unnoticed by the gate. */
  read({ delegationId, botId }: DiscussionLedgerKey): DiscussionLedgerRecord[] {
    if (!this.exists()) {
      return []
    }
    return this.db
      .prepare(`SELECT data FROM ${TABLE} WHERE delegation_id = ? AND bot_id = ? ORDER BY id`)
      .all(delegationId, botId)
      .map((row) => DiscussionLedgerRecordSchema.parse(JSON.parse(String(row.data))))
  }

  /** Called inside the caller's own transaction. */
  forgetBot(botId: string): void {
    if (this.exists()) {
      this.db.prepare(`DELETE FROM ${TABLE} WHERE bot_id = ?`).run(botId)
    }
  }
}
