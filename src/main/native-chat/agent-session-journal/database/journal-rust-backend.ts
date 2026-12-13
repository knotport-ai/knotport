import { access } from 'node:fs/promises'
import Database from '../../../sqlite/sync-database'
import {
  closeRustJournalStore,
  tryRustJournalPromote,
  tryRustJournalReadPage,
  tryRustJournalWriteBatch
} from '../../../native-backend/rust-journal-bridge'
import type {
  RustDaemonRequestOptions,
  RustJournalPageItem
} from '../../../native-backend/rust-daemon-types'
import { openJournalDomainDatabase } from './journal-domain-database'
import { runJournalTransaction } from './journal-database'

export type JournalBackendEngine = 'rust' | 'node-sqlite'

export type JournalBatchWriteStep = {
  itemId: string
  ordinal: number
  revision?: number
  sequence?: number
  sequenceIndex?: number
  ownerFence?: number
  kind?: string | null
  messageRole?: string | null
  payloadJson: string
  wireJson?: string | null
}

export type JournalBatchWriteCommand = {
  sessionId: string
  workspaceId?: string
  epoch: string
  urgent?: boolean
  savedAt?: number
  steps: readonly JournalBatchWriteStep[]
}

export type JournalBatchWriteResult = {
  engine: JournalBackendEngine
  stepsWritten: number
  batchSize: number
  requestId?: number
}

export type JournalItemsPageQuery = {
  sessionId: string
  epoch: string
  afterOrdinal?: number | null
  limit: number
}

export type JournalItemsPageResult = {
  engine: JournalBackendEngine
  sessionId: string
  epoch: string
  nextCursor: number | null
  hasMore: boolean
  items: RustJournalPageItem[]
}

/**
 * Writes a batch of `journal_items` rows into `agent-session-domain.db`.
 * Routes through `knotport-journal` in `knotportd-rs` when `KNOTPORT_RUST_JOURNAL` is enabled
 * and the binary is available, falling back automatically to `node:sqlite` otherwise.
 */
export async function writeJournalItemsBatch(
  dbPath: string,
  command: JournalBatchWriteCommand,
  options?: RustDaemonRequestOptions
): Promise<JournalBatchWriteResult> {
  const rustReceipt = await tryRustJournalWriteBatch(
    {
      dbPath,
      sessionId: command.sessionId,
      workspaceId: command.workspaceId ?? 'default',
      epoch: command.epoch,
      urgent: command.urgent ?? false,
      savedAt: command.savedAt ?? Date.now(),
      steps: command.steps.map((step) => ({
        item_id: step.itemId,
        ordinal: step.ordinal,
        revision: step.revision ?? 1,
        sequence: step.sequence ?? step.ordinal + 1,
        sequence_index: step.sequenceIndex ?? 0,
        owner_fence: step.ownerFence ?? 1,
        kind: step.kind ?? null,
        message_role: step.messageRole ?? null,
        payload_json: step.payloadJson,
        wire_json: step.wireJson ?? null
      }))
    },
    options
  )
  if (rustReceipt !== null) {
    return {
      engine: 'rust',
      stepsWritten: rustReceipt.stepsWritten,
      batchSize: rustReceipt.batchSize,
      requestId: rustReceipt.requestId
    }
  }
  return writeJournalItemsBatchNodeSqlite(dbPath, command)
}

/**
 * Reads an ordered paginated window of visible `journal_items` from `agent-session-domain.db`.
 * Routes through `knotport-journal`'s concurrent WAL read pool when enabled and available,
 * falling back automatically to `node:sqlite` otherwise.
 */
export async function readJournalItemsPage(
  dbPath: string,
  query: JournalItemsPageQuery,
  options?: RustDaemonRequestOptions
): Promise<JournalItemsPageResult> {
  const rustPage = await tryRustJournalReadPage(
    {
      dbPath,
      sessionId: query.sessionId,
      epoch: query.epoch,
      afterOrdinal: query.afterOrdinal ?? null,
      limit: query.limit
    },
    options
  )
  if (rustPage !== null) {
    return {
      engine: 'rust',
      sessionId: rustPage.sessionId,
      epoch: rustPage.epoch,
      nextCursor: rustPage.nextCursor,
      hasMore: rustPage.hasMore,
      items: rustPage.items
    }
  }
  return readJournalItemsPageNodeSqlite(dbPath, query)
}

export async function promoteJournalSessionWrites(
  dbPath: string,
  sessionId: string,
  options?: RustDaemonRequestOptions
): Promise<{ engine: JournalBackendEngine; promoted: number }> {
  const result = await tryRustJournalPromote(dbPath, sessionId, options)
  if (result !== null) {
    return { engine: 'rust', promoted: result.promoted }
  }
  return { engine: 'node-sqlite', promoted: 0 }
}

export function closeJournalRustBackend(
  dbPath: string,
  options?: RustDaemonRequestOptions
): Promise<void> {
  return closeRustJournalStore(dbPath, options)
}

function writeJournalItemsBatchNodeSqlite(
  dbPath: string,
  command: JournalBatchWriteCommand
): JournalBatchWriteResult {
  const { db, readOnly } = openJournalDomainDatabase(dbPath)
  try {
    if (readOnly) {
      throw new Error('journal domain database is read-only')
    }
    const workspaceId = command.workspaceId ?? 'default'
    const savedAt = command.savedAt ?? Date.now()
    let maxSeq = 0
    let maxFence = 0
    for (const step of command.steps) {
      const seq = step.sequence ?? step.ordinal + 1
      const fence = step.ownerFence ?? 1
      if (seq > maxSeq) {
        maxSeq = seq
      }
      if (fence > maxFence) {
        maxFence = fence
      }
    }

    runJournalTransaction(db, () => {
      db.prepare(
        `INSERT INTO journal_chat_state(session_id, workspace_id, epoch, last_sequence, highest_fence, last_activity_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           epoch = excluded.epoch,
           last_sequence = MAX(journal_chat_state.last_sequence, excluded.last_sequence),
           highest_fence = MAX(journal_chat_state.highest_fence, excluded.highest_fence),
           last_activity_at = MAX(journal_chat_state.last_activity_at, excluded.last_activity_at)`
      ).run(command.sessionId, workspaceId, command.epoch, maxSeq, maxFence, savedAt)

      const upsertItem = db.prepare(
        `INSERT INTO journal_items (
           session_id, epoch, item_id, ordinal, revision, sequence, sequence_index,
           owner_fence, kind, message_role, payload_json, wire_json
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, epoch, item_id) DO UPDATE SET
           ordinal = excluded.ordinal,
           revision = excluded.revision,
           sequence = excluded.sequence,
           sequence_index = excluded.sequence_index,
           owner_fence = excluded.owner_fence,
           kind = excluded.kind,
           message_role = excluded.message_role,
           payload_json = excluded.payload_json,
           wire_json = excluded.wire_json`
      )

      for (const step of command.steps) {
        upsertItem.run(
          command.sessionId,
          command.epoch,
          step.itemId,
          step.ordinal,
          step.revision ?? 1,
          step.sequence ?? step.ordinal + 1,
          step.sequenceIndex ?? 0,
          step.ownerFence ?? 1,
          step.kind ?? null,
          step.messageRole ?? null,
          step.payloadJson,
          step.wireJson ?? null
        )
      }
    })

    return {
      engine: 'node-sqlite',
      stepsWritten: command.steps.length,
      batchSize: 1
    }
  } finally {
    db.close()
  }
}

type StoredJournalPageRow = {
  ordinal: number
  item_id: string
  revision: number
  sequence: number
  payload_json: string
}

async function fileExistsAsync(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function readJournalItemsPageNodeSqlite(
  dbPath: string,
  query: JournalItemsPageQuery
): Promise<JournalItemsPageResult> {
  const limit = Number.isFinite(query.limit) ? Math.max(1, Math.floor(query.limit)) : 1
  if (!(await fileExistsAsync(dbPath))) {
    return {
      engine: 'node-sqlite',
      sessionId: query.sessionId,
      epoch: query.epoch,
      nextCursor: null,
      hasMore: false,
      items: []
    }
  }

  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    db.pragma('busy_timeout = 5000')
    const hasAfter = query.afterOrdinal !== null && query.afterOrdinal !== undefined
    const rows = (
      hasAfter
        ? db
            .prepare(
              `SELECT ordinal, item_id, revision, sequence, payload_json
               FROM journal_items
               WHERE session_id = ? AND epoch = ? AND hidden = 0 AND ordinal > ?
               ORDER BY ordinal ASC
               LIMIT ?`
            )
            .all(query.sessionId, query.epoch, query.afterOrdinal!, limit + 1)
        : db
            .prepare(
              `SELECT ordinal, item_id, revision, sequence, payload_json
               FROM journal_items
               WHERE session_id = ? AND epoch = ? AND hidden = 0
               ORDER BY ordinal ASC
               LIMIT ?`
            )
            .all(query.sessionId, query.epoch, limit + 1)
    ) as StoredJournalPageRow[]

    const hasMore = rows.length > limit
    const pageRows = hasMore ? rows.slice(0, limit) : rows
    const items: RustJournalPageItem[] = pageRows.map((row) => ({
      ordinal: Number(row.ordinal),
      itemId: String(row.item_id),
      revision: Number(row.revision),
      sequence: Number(row.sequence),
      payload: JSON.parse(String(row.payload_json))
    }))
    const lastOrdinal = items.at(-1)?.ordinal ?? null

    return {
      engine: 'node-sqlite',
      sessionId: query.sessionId,
      epoch: query.epoch,
      nextCursor: hasMore ? lastOrdinal : null,
      hasMore,
      items
    }
  } finally {
    db.close()
  }
}
