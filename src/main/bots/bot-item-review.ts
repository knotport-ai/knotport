import type { BotItem, BotItemLinkView } from '../../shared/bots/bot-items'
import { isLiveBotItemWorker } from '../../shared/bots/bot-items'
import type SyncDatabase from '../sqlite/sync-database'

/** One outstanding decision per item. Mail delivery and reading the item never acknowledge it.
 *  Keep only the latest revision, never a copy of the report or the owner's answer. */
export function ensureItemReviews(db: SyncDatabase): void {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='item_reviews'").get()) {
    return
  }
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS item_reviews (
      item_uid TEXT PRIMARY KEY, revision TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS item_review_status AFTER INSERT ON item_events
      WHEN NEW.kind = 'status'
    BEGIN
      DELETE FROM item_reviews WHERE item_uid = NEW.item_uid;
      INSERT INTO item_reviews SELECT NEW.item_uid, 'answer:' || NEW.id, NEW.created_at
        WHERE json_extract(NEW.actor, '$.kind') = 'owner'
          AND json_extract(NEW.data, '$.from') = 'needs_you'
          AND json_extract(NEW.data, '$.to') = 'working'
          AND json_extract(NEW.data, '$.cause') = 'answer';
    END;
    CREATE TRIGGER IF NOT EXISTS item_review_link AFTER INSERT ON item_links
      WHEN NEW.kind IN ('dispatch', 'automation')
    BEGIN
      DELETE FROM item_reviews WHERE item_uid = NEW.item_uid AND EXISTS (
        SELECT 1 FROM item_events e JOIN items i ON i.uid = e.item_uid
        WHERE e.id = NEW.added_event AND i.uid = NEW.item_uid
          AND json_extract(e.actor, '$.botId') = i.owner_bot_id
      );
    END;
    CREATE TRIGGER IF NOT EXISTS item_review_reassign AFTER UPDATE OF owner_bot_id, assignee_kind ON items
      WHEN NEW.owner_bot_id <> OLD.owner_bot_id OR NEW.assignee_kind IS NOT OLD.assignee_kind
    BEGIN
      DELETE FROM item_reviews WHERE item_uid = NEW.uid;
    END;
    CREATE TRIGGER IF NOT EXISTS item_review_delete AFTER DELETE ON items
    BEGIN
      DELETE FROM item_reviews WHERE item_uid = OLD.uid;
    END;
    INSERT OR IGNORE INTO item_reviews
      SELECT i.uid, 'answer:' || e.id, e.created_at FROM items i JOIN item_events e
        ON e.id = (SELECT MAX(id) FROM item_events WHERE item_uid = i.uid AND kind = 'status')
      WHERE i.status = 'working' AND json_extract(e.actor, '$.kind') = 'owner'
        AND json_extract(e.data, '$.cause') = 'answer'
        AND NOT EXISTS (SELECT 1 FROM item_links WHERE item_uid = i.uid
          AND kind IN ('dispatch','automation') AND added_event > e.id);
    COMMIT;
  `)
}

export type WorkerReview = { uid: string; ref: string; dispatch: string; at: number }

/** Replays and late callbacks cannot revive an earlier working period or supersede a newer result. */
export function rememberWorkerReviews(db: SyncDatabase, reviews: readonly WorkerReview[]): void {
  const put = db.prepare(`
    INSERT INTO item_reviews(item_uid, revision, at)
      SELECT uid, ?, ? FROM items WHERE uid = ? AND status = 'working'
        AND assignee_kind IS NULL
        AND EXISTS (SELECT 1 FROM item_links WHERE item_uid = uid AND kind = 'dispatch' AND ref = ?)
        AND NOT EXISTS (SELECT 1 FROM item_events e WHERE e.item_uid = uid AND e.kind = 'status'
          AND e.created_at > ?)
        AND NOT EXISTS (SELECT 1 FROM item_links l JOIN item_events e ON e.id = l.added_event
          WHERE l.item_uid = uid AND l.kind IN ('dispatch','automation')
            AND e.created_at > ? AND json_extract(e.actor, '$.botId') = items.owner_bot_id)
      ON CONFLICT(item_uid) DO UPDATE SET revision = excluded.revision, at = excluded.at
        WHERE excluded.at > item_reviews.at OR
          (excluded.at = item_reviews.at AND excluded.revision > item_reviews.revision)`)
  for (const { uid, dispatch, ref, at } of reviews) {
    put.run(`worker:${dispatch}:${at}`, at, uid, ref, at, at)
  }
}

export function pendingItemReview(
  revision: string | undefined,
  links: readonly BotItemLinkView[]
): BotItem['review'] {
  if (
    !revision ||
    links.some(
      (link) =>
        (link.kind === 'dispatch' && isLiveBotItemWorker(link.state)) ||
        (link.kind === 'automation' && link.active)
    )
  ) {
    return undefined
  }
  return { kind: revision.startsWith('answer:') ? 'answer' : 'worker', revision }
}
