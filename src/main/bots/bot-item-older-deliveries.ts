// "Clear older deliveries": deliveries still waiting on the owner in a chat that has since settled a later
// one. Read from the events' structure alone (which chat, which delivery came later, how its item closed),
// never from words or age.
import type SyncDatabase from '../sqlite/sync-database'
import { botItemEventId } from '../../shared/bots/bot-items'
import { ITEM_DISPLAY_STATUS } from './bot-items-rows'
import { peopleScope } from './bot-item-people-scope'
import type { BotItemListQuery } from './bot-items-reads'

export type ClearableDeliveryScope = Pick<BotItemListQuery, 'botId' | 'chatIds' | 'actsForAccounts'>

/** An item and the delivery it waits on, which Dismiss names so a newer question is never dismissed. */
export type ClearableDelivery = { uid: string; questionId: string }

/** Items the owner snoozed are hidden from Needs you, so they are left out here too. */
export function clearableBotItemDeliveries(
  db: SyncDatabase,
  scope: ClearableDeliveryScope,
  now: number
): ClearableDelivery[] {
  const people = peopleScope(scope)
  const chats = scope.chatIds
    ? {
        sql: ' AND items.chat_id IN (SELECT value FROM json_each(?))',
        args: [JSON.stringify(scope.chatIds)]
      }
    : { sql: '', args: [] }
  return db
    .prepare(
      `SELECT items.uid AS uid, ask.id AS ask FROM items
         JOIN item_events ask ON ask.id = items.question_event AND ask.item_uid = items.uid
        WHERE items.owner_bot_id = ? AND items.status = 'needs_you'
          AND ${ITEM_DISPLAY_STATUS} = 'needs_you'
          AND (items.snoozed_until IS NULL OR items.snoozed_until <= ?)${chats.sql}${people.sql}
          AND ask.kind = 'commented' AND json_valid(ask.data)
          AND json_extract(ask.data, '$.ask.delivery') = 1
          AND EXISTS (
            SELECT 1 FROM items later
              JOIN item_events delivery ON delivery.item_uid = later.uid AND delivery.id > ask.id
              JOIN item_events closed ON closed.item_uid = later.uid AND closed.id > delivery.id
             WHERE later.owner_bot_id = items.owner_bot_id AND later.status = 'done'
               AND later.chat_id = items.chat_id AND later.uid <> items.uid
               AND later.acts_for_accounts IS items.acts_for_accounts
               AND delivery.kind = 'commented' AND json_valid(delivery.data)
               AND (json_extract(delivery.data, '$.ask.delivery') = 1
                 OR json_extract(delivery.data, '$.delivery') = 1)
               AND closed.kind = 'status' AND json_valid(closed.data)
               AND json_extract(closed.data, '$.to') = 'done'
               AND json_extract(closed.data, '$.cause') IS NOT 'dismissed'
          )
        ORDER BY ask.id`
    )
    .all(scope.botId, now, ...chats.args, ...people.args)
    .map((row) => ({ uid: String(row.uid), questionId: botItemEventId(Number(row.ask)) }))
}
