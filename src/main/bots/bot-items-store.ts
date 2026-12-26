// Bot items on this host (bot-items.sqlite, next to bot-work.sqlite): one row of current state per
// item and an append-only event log, each write one transaction with any mail it owes. The status machine and who may write which field are enforced inside those transactions.
import { ensureItemReviews } from './bot-item-review'
import SyncDatabase from '../sqlite/sync-database'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../shared/agent-session/agent-session-attachments'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import {
  ensureIncrementalAutoVacuum,
  runBoundedIncrementalVacuum
} from '../sqlite/incremental-auto-vacuum'
import { BotItemError } from './bot-item-error'
import { isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { ensureKeptWaitingAsks } from './bot-item-waiting-ask-keep'
import { restorePartialAnswers } from './bot-item-partial-answers'
import { migrateBotItems } from './bot-items-schema'
import { isPeopleBotItemsFile, isPrivateBotItemsFile } from './bot-items-storage-compatibility'
import { BotItemsOwner } from './bot-items-owner'
import {
  BotPrWatchTables,
  type BotPrWatchArmInput,
  type BotPrWatchSyncScope
} from './bot-pr-watch-tables'
import {
  isCapPause,
  isWatchActive,
  type BotPrWatchPatch,
  type BotPrWatchRecord
} from './bot-pr-watch-triggers'
import { prWatchCapAsk } from './bot-item-host-asks'
import { ownerCommentAttachmentBody } from './bot-item-comment-attachment-body'
import { agentSessionAttachmentReferences } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { forgetBotItemLineage } from './bot-item-lineage-table'
import { eventRecordOf } from './bot-items-rows'
import { BotItemNeedsYouCounts } from './bot-item-needs-you-counts'
import type { BotItemListQuery } from './bot-items-reads'
import {
  DiscussionLedgerTable,
  type DiscussionLedgerKey,
  type DiscussionLedgerRecord
} from './discussions/discussion-ledger-table'

export { BotItemError }

const OWED_ATTACHMENT_COMMENTS = `mail = 'owed' AND kind = 'commented'
  AND json_extract(actor, '$.kind') = 'owner'
  AND (json_array_length(data, '$.images') > 0
    OR instr(lower(json_extract(data, '$.text')), '${AGENT_SESSION_ATTACHMENTS_DIR_NAME}') > 0)`

export class BotItemsStore extends BotItemsOwner {
  private readonly needsYouCounts = new BotItemNeedsYouCounts(this.db)
  private readonly prWatches = new BotPrWatchTables(
    this.db,
    this.readOnly,
    (write) => this.transaction(write),
    (from, to) => isWatchActive(from) && isCapPause(to.pausedReason) && this.askAtPrWatchCap(to)
  )
  private readonly discussions = new DiscussionLedgerTable(this.db, (write) =>
    this.transaction(write)
  )

  /** The file lives in the profile folder, which exists before any runtime reads it. */
  static open(path: string): BotItemsStore {
    const db = new SyncDatabase(path)
    try {
      // Set incremental auto_vacuum before WAL/DDL on new files; defer legacy VACUUM until access is verified.
      ensureIncrementalAutoVacuum(db, { allowVacuumConversion: false })
      db.pragma('busy_timeout = 5000')
      const access = migrateBotItems(db, isPrivateBotItemsFile(path))
      if (access !== 'read-only' && path !== ':memory:') {
        db.pragma('journal_mode = WAL')
      }
      if (access === 'current') {
        ensureIncrementalAutoVacuum(db)
        ensureKeptWaitingAsks(db)
        ensureItemReviews(db)
        db.exec(`CREATE INDEX IF NOT EXISTS idx_item_events_comment_request
          ON item_events(item_uid, json_extract(data, '$.requestId'))
          WHERE kind = 'commented' AND json_extract(data, '$.requestId') IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_item_events_owed_attachment_comments
          ON item_events(id) WHERE ${OWED_ATTACHMENT_COMMENTS};
          CREATE UNIQUE INDEX IF NOT EXISTS idx_item_events_bot_mail
          ON item_events(json_extract(data, '$.botMailId')) WHERE json_extract(data, '$.botMailId') IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_item_events_received
          ON item_events(item_uid, id) WHERE json_extract(data, '$.botMailId') IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_item_events_status_at
          ON item_events(item_uid, created_at) WHERE kind = 'status'`)
      }
      if (access !== 'read-only' && path !== ':memory:') {
        hardenSqliteDatabaseFiles(path)
      }
      const store = new BotItemsStore(db, access === 'read-only', isPeopleBotItemsFile(path))
      if (access === 'current' && path !== ':memory:') {
        restorePartialAnswers(db, (apply) => store.transaction(apply))
      }
      return store
    } catch (error) {
      db.close()
      throw error
    }
  }

  /** Visible Needs you counts and newest non-owner events, plus the next time to refresh. */
  needsYou(
    botIds: readonly string[],
    now: number,
    legacyDays?: Readonly<Record<string, number | null>>,
    people: Pick<BotItemListQuery, 'actsForAccounts'> = { actsForAccounts: null }
  ) {
    return this.needsYouCounts.read(botIds, now, legacyDays, people)
  }

  /** Accepted uploads stay with the outbox until mail has custody, even when the first chat is deleted. */
  owedCommentAttachmentUploads(root: string): string[] {
    const uploads = new Set<string>()
    const rows = this.db
      .prepare(`SELECT * FROM item_events WHERE ${OWED_ATTACHMENT_COMMENTS} ORDER BY id`)
      .iterate()
    for (const row of rows) {
      const body = ownerCommentAttachmentBody(eventRecordOf(row))
      if (body) {
        for (const id of agentSessionAttachmentReferences(root, body)) {
          uploads.add(id)
        }
      }
    }
    return [...uploads]
  }

  /** The watch's item asks its owner; the answer resumes the watch (`BotPrWatchTables.sync`). A question
   *  already waiting stays, with the pause said in a comment under it. */
  private askAtPrWatchCap({
    itemUid,
    botId,
    prSubject,
    pausedReason,
    updatedAt
  }: BotPrWatchRecord) {
    const item = this.get(itemUid)
    if (!item || item.ownerBotId !== botId || !isOpenBotItemStatus(item.status)) {
      return
    }
    const ask = prWatchCapAsk({ prSubject, pausedReason })
    this.applySet(
      itemUid,
      item.status === 'needs_you' ? { comment: ask.context } : { status: 'needs_you', ask },
      { kind: 'bot', botId, chatId: item.chatId },
      updatedAt
    )
  }

  prWatchByPr = (prSubject: string) => this.prWatches.byPr(prSubject)
  prWatchArm = (input: BotPrWatchArmInput) => this.prWatches.arm(input)
  prWatchUpdate = (botId: string, prSubject: string, patch: BotPrWatchPatch) =>
    this.prWatches.update(botId, prSubject, patch)
  prWatchMarkTerminal = (
    prSubject: string,
    reason: 'merged' | 'closed',
    eventKey: string | null,
    now = Date.now()
  ) => this.prWatches.markTerminal(prSubject, reason, eventKey, now)
  prWatchSync = (scope: BotPrWatchSyncScope, now = Date.now()) => this.prWatches.sync(scope, now)
  prWatchForgetBot = (botId: string) => this.prWatches.forgetBot(botId)

  discussionLedgerAdd = (
    key: DiscussionLedgerKey,
    record: DiscussionLedgerRecord,
    now = Date.now()
  ): void => this.discussions.add(key, record, now)
  discussionLedger = (key: DiscussionLedgerKey) => this.discussions.read(key)

  /** Hard-delete all items, events, links, and PR watches owned by a deleted bot, then reclaim freed pages. */
  deleteBot(botId: string): { items: number; events: number; links: number; prWatches: number } {
    if (this.readOnly) {
      return { items: 0, events: 0, links: 0, prWatches: 0 }
    }
    const deleted = this.transaction(() => {
      this.discussions.forgetBot(botId)
      forgetBotItemLineage(this.db, botId)
      const events = Number(
        this.db
          .prepare(
            'DELETE FROM item_events WHERE item_uid IN (SELECT uid FROM items WHERE owner_bot_id = ?)'
          )
          .run(botId).changes
      )
      const links = Number(
        this.db
          .prepare(
            'DELETE FROM item_links WHERE item_uid IN (SELECT uid FROM items WHERE owner_bot_id = ?)'
          )
          .run(botId).changes
      )
      const prWatches = Number(
        this.db
          .prepare(
            'DELETE FROM bot_pr_watches WHERE bot_id = ? OR item_uid IN (SELECT uid FROM items WHERE owner_bot_id = ?)'
          )
          .run(botId, botId).changes
      )
      const items = Number(
        this.db.prepare('DELETE FROM items WHERE owner_bot_id = ?').run(botId).changes
      )
      return { items, events, links, prWatches }
    })
    if (deleted.items + deleted.events + deleted.links + deleted.prWatches > 0) {
      runBoundedIncrementalVacuum(this.db)
    }
    return deleted
  }

  shrinkMemory(): void {
    if (!this.db.isTransaction) {
      try {
        this.db.pragma('shrink_memory')
      } catch {
        // Best-effort release of idle SQLite page cache.
      }
    }
  }
}
