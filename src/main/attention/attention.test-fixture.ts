// A profile folder with the real databases an owner's rhythm is read from, and rows put straight into
// them. What a row must hold and a test says nothing of is filled in with a marker, so a test can tell
// that none of it was read.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AccountIdSchema } from '../../shared/conversations/people'
import { BotItemsStore } from '../bots/bot-items-store'
import { goalStoreFile } from '../bots/goals/goal-store-file'
import { GoalStore } from '../bots/goals/goal-store'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/journal-domain-schema'
import { migrateChatStoreSchema } from '../people/chat/chat-store-ddl'
import { createCoreTablesSql } from '../runtime/orchestration/db/schema/create-core-tables-sql'
import { createGraphTablesSql } from '../runtime/orchestration/db/schema/create-graph-tables-sql'
import SyncDatabase from '../sqlite/sync-database'
import { rhythmSourceFiles } from './rhythm-source-files'

export const OWNER = AccountIdSchema.parse('account-owner')
/** Stands in every text column a test leaves alone. It must never turn up in what was learned. */
export const PRIVATE_TEXT = 'private-words-nobody-reads'

type Values = Record<string, string | number | null>

export function within<T>(path: string, run: (db: SyncDatabase) => T): T {
  const db = new SyncDatabase(path)
  db.pragma('foreign_keys = OFF')
  try {
    return run(db)
  } finally {
    db.close()
  }
}

/** Puts rows into a table, each column a row must have and says nothing of filled in. */
export function insert(path: string, table: string, rows: readonly Values[]): void {
  within(path, (db) => {
    const filled: Values = {}
    for (const { name, type, notnull, dflt_value, pk } of db
      .prepare(`PRAGMA table_info(${table})`)
      .all()) {
      if (notnull === 1 && dflt_value === null && !(pk === 1 && type === 'INTEGER')) {
        filled[String(name)] = type === 'TEXT' ? PRIVATE_TEXT : 0
      }
    }
    db.exec('BEGIN')
    for (const row of rows) {
      const all = Object.entries({ ...filled, ...row })
      db.prepare(
        `INSERT INTO ${table} (${all.map(([name]) => name).join(', ')})
         VALUES (${all.map(() => '?').join(', ')})`
      ).run(...all.map(([, value]) => value))
    }
    db.exec('COMMIT')
  })
}

const utcText = (at: number): string => new Date(at).toISOString()

export type OwnerProfile = ReturnType<typeof ownerProfile>

export function ownerProfile() {
  const folder = mkdtempSync(join(tmpdir(), 'attention-'))
  const files = rhythmSourceFiles({ profile: folder, userData: folder, account: OWNER })
  const people = files.people!.path
  const goals = goalStoreFile(folder)
  mkdirSync(dirname(people), { recursive: true })
  within(files.journal, (db) => migrateJournalDomainSchema(db))
  within(people, (db) => migrateChatStoreSchema(db))
  within(files.orchestration, (db) =>
    db.exec(`${createCoreTablesSql()}\n${createGraphTablesSql()}`)
  )
  BotItemsStore.open(files.items).dispose()
  GoalStore.open(goals).dispose()
  let made = 0
  const id = (): string => `row-${++made}`
  return {
    folder,
    files,
    goals,
    /** The owner sent an agent a message, unless `body` says it came from elsewhere. */
    typed(
      at: number | readonly number[],
      body: Record<string, unknown> = {},
      over: Values = {}
    ): void {
      insert(
        files.journal,
        'journal_submission_attempts',
        [at].flat().map((submitted) => ({
          session_id: 'chat-1',
          message_id: id(),
          item_id: id(),
          submitted_at: submitted,
          current: 1,
          admitted_personal: 1,
          admission_body_json: JSON.stringify({
            text: PRIVATE_TEXT,
            typedBy: { by: 'host' },
            ...body
          }),
          payload_json: JSON.stringify({ text: PRIVATE_TEXT }),
          ...over
        }))
      )
    },
    /** A bot put an item to the owner. */
    asked(uid: string, at: number, actor: Record<string, unknown> = { kind: 'bot' }): void {
      insert(files.items, 'item_events', [
        {
          item_uid: uid,
          kind: 'status',
          actor: JSON.stringify(actor),
          data: JSON.stringify({ from: 'working', to: 'needs_you', note: PRIVATE_TEXT }),
          created_at: at
        }
      ])
    },
    /** The owner, or whoever `actor` names, moved an item on. */
    moved(uid: string, at: number, actor: Record<string, unknown> = { kind: 'owner' }): void {
      insert(files.items, 'item_events', [
        {
          item_uid: uid,
          kind: 'status',
          actor: JSON.stringify(actor),
          data: JSON.stringify({ from: 'needs_you', to: 'working', note: PRIVATE_TEXT }),
          created_at: at
        }
      ])
    },
    /** Someone wrote in a chat between people. `over`: what else that message says of itself. */
    wrote(
      at: number | readonly number[],
      sender: string = OWNER,
      kind = 'person',
      over: Values = {}
    ): void {
      insert(
        people,
        'message',
        [at].flat().map((written) => {
          const client = id()
          return {
            conv_id: 'chat-1',
            client_id: client,
            server_id: `server-${client}`,
            server_seq: made,
            sender,
            sender_kind: kind,
            created_at: utcText(written),
            ...over
          }
        })
      )
    },
    decided(at: number, waitedMs: number): void {
      insert(files.orchestration, 'decision_gates', [
        {
          id: id(),
          status: 'resolved',
          created_at: utcText(at).slice(0, 19).replace('T', ' '),
          resolved_at: utcText(at + waitedMs)
            .slice(0, 19)
            .replace('T', ' ')
        }
      ])
    }
  }
}
