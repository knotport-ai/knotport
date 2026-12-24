// Mail stays authoritative for delivery and answers. Link it only after admission, then publish the
// item's uid on the request. A crash between files is repaired by replaying the same message id.
import { parseKnotportSessionAddress } from '../../../../../../shared/agent-session/identity/knotport-session-address'
import { BOT_ITEM_MAIL_ID_PREFIX } from '../../../../../../shared/bots/bot-item-note-runs'
import { BOT_ASK_WAIT_HOURS } from '../../../../../../shared/bots/bot-request-card'
import { botItemPeopleOfChat } from '../../../../../bots/bot-item-access'
import { BotItemError } from '../../../../../bots/bot-item-error'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { MessageRow } from '../../../../orchestration/db/orchestration-records'
import { botRequestRecord } from './bot-request-record'

function destination(db: OrchestrationDb, message: MessageRow) {
  const handle =
    message.to_handle === `run:${message.run_id}`
      ? db.db
          .prepare('SELECT terminal_handle FROM run_coordinator_handles WHERE run_id = ? LIMIT 1')
          .get(message.run_id)?.terminal_handle
      : message.to_handle
  return typeof handle === 'string' ? parseKnotportSessionAddress(handle) : null
}

type Choice = { botId: string; uid: string | null }

export async function routeBotRequestTask(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  messageId: string,
  choice?: Choice,
  isCurrent: () => boolean = () => true
): Promise<string | null> {
  if (messageId.startsWith(BOT_ITEM_MAIL_ID_PREFIX)) {
    return null
  }
  const record = botRequestRecord(db, messageId)
  if (
    !record?.fromBotId ||
    record.group ||
    record.fromBotId === record.toBotId ||
    (choice && (choice.botId !== record.toBotId || record.item || record.purpose === 'status'))
  ) {
    return null
  }
  if (record.routedItem) {
    return record.routedItem
  }
  if (choice && (record.taskRouting !== 'choose' || db.getBotRequestOutcome(messageId))) {
    return null
  }
  if (!choice && record.taskRouting && record.taskRouting !== 'queued') {
    return null
  }
  const bot = runtime.bots.list().find((entry) => entry.id === record.toBotId)
  const message = db.getMessageById(messageId)
  const session = message && destination(db, message)
  if (!bot || !message || !session) {
    return null
  }
  const items = runtime.botItems
  const root = (id: string) => items.chatRootOf(id)
  const chatId = root(session)
  const prior = message.thread_id ? botRequestRecord(db, message.thread_id) : null
  const threadItem =
    prior?.fromBotId === record.fromBotId && prior.toBotId === bot.id ? prior.routedItem : undefined
  const uid = await items.store().routeRequest({
    threadItem,
    legacy: record.taskRouting === undefined,
    messageId,
    ownerBotId: bot.id,
    chatId,
    source: items.chatSource(bot, chatId, root, items.chatTitleOf(chatId)),
    actsForAccounts: botItemPeopleOfChat(runtime, chatId),
    actsFor: record.askers,
    senderBotId: record.fromBotId,
    fromWorker: record.fromWorker,
    sender: record.fromBotName ?? 'Bot',
    lineage: {
      ...(record.senderItem ? { parentItemId: record.senderItem } : {}),
      ...(record.senderRun ? { parentRunId: record.senderRun.runId, origin: record.senderRun } : {})
    },
    purpose: record.purpose,
    subject: message.subject,
    body: message.body,
    receivedAt: message.created_at,
    explicit: record.item,
    choice
  })
  if (!isCurrent()) {
    return null
  }
  if (!uid) {
    db.db
      .prepare(`UPDATE bot_requests SET record=json_set(record,'$.taskRouting',?)
      WHERE message_id=? AND json_extract(record,'$.routedItem') IS NULL`)
      .run(record.purpose === 'status' ? 'info' : 'choose', messageId)
    return null
  }
  db.db
    .prepare(`UPDATE bot_requests SET record=json_set(json_remove(record,'$.taskRouting'),'$.routedItem',?)
    WHERE message_id=?`)
    .run(uid, messageId)
  items.changed([{ uid, ownerBotId: bot.id }])
  return uid
}

export async function chooseBotRequestTask(
  runtime: KnotportRuntimeService,
  messageId: string,
  choice: Choice
) {
  const uid = await routeBotRequestTask(runtime, runtime.getOrchestrationDb(), messageId, choice)
  if (!uid) {
    throw new BotItemError('not_found', 'This request is no longer waiting for a task.')
  }
  return { uid }
}

export async function projectBotMail(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  messageId: string,
  isCurrent?: () => boolean
) {
  try {
    await routeBotRequestTask(runtime, db, messageId, undefined, isCurrent)
  } catch {
    // The send has committed. Never tell the sender to send another copy, or suppress the nudge.
    console.warn('[bots] Could not link a request to its task. It will retry on reopen.')
  }
}

/** Upgrade just the unsettled rows the sidebar can show. Never resurrect completed work.
 *  An unroutable status remains in the mailbox without a task. */
export async function recoverBotRequestTasks(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  isCurrent: () => boolean
) {
  if (!isCurrent()) {
    return
  }
  const rows = db.db
    .prepare(`SELECT r.message_id FROM bot_requests r JOIN messages m ON m.id=r.message_id
    LEFT JOIN bot_request_outcomes o ON o.message_id=r.message_id
    WHERE r.from_bot_id IS NOT NULL AND r.from_bot_id<>r.to_bot_id AND json_valid(r.record)
      AND json_extract(r.record,'$.routedItem') IS NULL
      AND (json_extract(r.record,'$.taskRouting')='queued' OR
        (json_extract(r.record,'$.taskRouting') IS NULL AND o.message_id IS NULL AND r.created_at >= datetime('now',?)))
      AND substr(r.message_id,1,?) <> ? ORDER BY r.created_at, m.sequence`)
    .all(`-${BOT_ASK_WAIT_HOURS} hours`, BOT_ITEM_MAIL_ID_PREFIX.length, BOT_ITEM_MAIL_ID_PREFIX)
  for (const row of rows) {
    if (!isCurrent()) {
      return
    }
    await projectBotMail(runtime, db, String(row.message_id), isCurrent)
  }
}

export async function recordTaskReply(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  original: MessageRow,
  reply: MessageRow,
  fromWorker = false
) {
  const record = botRequestRecord(db, original.id)
  if (!record?.routedItem) {
    return
  }
  const items = runtime.botItems
  const uid = record.routedItem
  const store = items.store()
  const item = await store.get(uid)
  if (!item || item.ownerBotId !== record.toBotId) {
    return
  }
  await store.routeRequest({
    messageId: reply.id,
    replyTo: original.id,
    actsForAccounts: item.actsForAccounts ?? undefined,
    ownerBotId: item.ownerBotId,
    chatId: item.chatId,
    source: item.source,
    senderBotId: record.toBotId,
    fromWorker,
    sender: record.toBotName,
    purpose: 'reply',
    subject: original.subject,
    body: reply.body,
    receivedAt: reply.created_at,
    explicit: uid
  })
  items.changed([item])
}
