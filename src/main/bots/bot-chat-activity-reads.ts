// The host reads behind `bots.chatTree`'s activity and task rows, each bounded by what is open now:
// a bot's open items, the requests between it and this host's other bots within the ask's wait, and
// the follow-up chains of the workers the tree shows.
import type { ChatAsk, ChatBotCounterpart } from '../../shared/bots/bot-chat-activity'
import type { ChatRequest, ChatTaskItem } from '../../shared/bots/bot-chat-tasks'
import { BOT_ASK_WAIT_HOURS } from '../../shared/bots/bot-request-card'
import { BOT_ITEM_MAIL_ID_PREFIX, itemUidOfRequest } from '../../shared/bots/bot-item-note-runs'
import { parseKnotportSessionAddress } from '../../shared/agent-session/identity/knotport-session-address'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { BotItemsRemote } from './bot-items-ops'
import { botItemAutomationWake, type BotItemAutomations } from './bot-items-link-join'

/** The chat an item or a mailbox belongs to: a Run's is the chat that coordinates it. */
export function chatOfMailbox(
  db: OrchestrationDb,
  rootOf: (sessionId: string) => string
): (chatId: string) => string {
  return (chatId) => {
    if (!chatId.startsWith('run:')) {
      return rootOf(chatId)
    }
    const handle = db.db
      .prepare('SELECT terminal_handle FROM run_coordinator_handles WHERE run_id = ? LIMIT 1')
      .get(chatId.slice('run:'.length))?.terminal_handle
    const session = typeof handle === 'string' ? parseKnotportSessionAddress(handle) : null
    return session ? rootOf(session) : chatId
  }
}

/** Each chat's open items in sight, newest activity first, by chat. */
export async function readChatItems(
  store: Pick<BotItemsRemote, 'chatActivityItems'> | null,
  botId: string,
  rootOf: (sessionId: string) => string,
  automations: BotItemAutomations = () => []
): Promise<Map<string, ChatTaskItem[]>> {
  const byChat = new Map<string, ChatTaskItem[]>()
  const rows = store ? await store.chatActivityItems(botId, Date.now()) : []
  const wakes = new Map(
    rows.some((item) => item.waitAutomationRefs?.length)
      ? automations()
          .filter((automation) => automation.enabled)
          .map((automation) => [automation.id, botItemAutomationWake(automation)] as const)
      : []
  )
  for (const { chatId, waitAutomationRefs, ...item } of rows) {
    const root = rootOf(chatId)
    const waitWakes = waitAutomationRefs?.flatMap((ref) => wakes.get(ref) ?? [])
    byChat.set(root, [
      ...(byChat.get(root) ?? []),
      waitWakes?.length ? { ...item, waitWakes } : item
    ])
  }
  return byChat
}

export type BotRequestsByChat = {
  /** What each chat asked or handed to the host's other bots. */
  asks: Map<string, ChatAsk[]>
  /** What the host's other bots asked or handed each chat, but for a task an item already holds. */
  requests: Map<string, ChatRequest[]>
}

/**
 * The questions and tasks between the bot and this host's other bots with no outcome yet, within the
 * wait an ask has for its answer, by the chat on the bot's side: the sender of what it asked, the
 * mailbox (or the Run its chat coordinates) of what it was asked. Naming the bots on the other side
 * lets the (from, to, created_at) index read only the wait's rows, however long the history.
 */
export function readBotRequests(
  db: OrchestrationDb,
  botId: string,
  rootOf: (sessionId: string) => string,
  names: ReadonlyMap<string, string>
): BotRequestsByChat {
  const others = JSON.stringify([...names.keys()].filter((id) => id !== botId))
  const open = `LEFT JOIN bot_request_outcomes o ON o.message_id = r.message_id
    WHERE r.created_at >= datetime('now', ?3) AND r.purpose IN ('question', 'handoff')
      AND o.message_id IS NULL`
  const rows = db.db
    .prepare(
      `SELECT 'asked' AS side, m.from_handle AS chat, r.to_bot_id AS other, r.purpose AS purpose,
          json_extract(r.record, '$.item') AS item, json_extract(r.record, '$.senderItem') AS own,
          json_extract(r.record, '$.answersRequest') AS answers, r.message_id AS message_id, m.subject AS subject, 0 AS pending
         FROM bot_requests r JOIN messages m ON m.id = r.message_id ${open}
          AND r.from_bot_id = ?1 AND r.to_bot_id IN (SELECT value FROM json_each(?2))
       UNION ALL
       SELECT 'received', CASE WHEN m.to_handle = 'run:' || m.run_id
            THEN (SELECT h.terminal_handle FROM run_coordinator_handles h
                   WHERE h.run_id = m.run_id LIMIT 1)
            ELSE m.to_handle END,
          r.from_bot_id, r.purpose, json_extract(r.record, '$.routedItem'), NULL, NULL, r.message_id, m.subject,
          json_extract(r.record, '$.taskRouting')='choose'
         FROM bot_requests r JOIN messages m ON m.id = r.message_id ${open}
          AND r.to_bot_id = ?1 AND r.from_bot_id IN (SELECT value FROM json_each(?2))
          AND substr(r.message_id, 1, ${BOT_ITEM_MAIL_ID_PREFIX.length}) <> '${BOT_ITEM_MAIL_ID_PREFIX}'`
    )
    .all(botId, others, `-${BOT_ASK_WAIT_HOURS} hours`)
  const asks = new Map<string, ChatAsk[]>()
  const requests = new Map<string, ChatRequest[]>()
  for (const row of rows) {
    const session = typeof row.chat === 'string' ? parseKnotportSessionAddress(row.chat) : null
    const other = typeof row.other === 'string' ? row.other : null
    const name = other === null ? undefined : names.get(other)
    const purpose = row.purpose === 'question' || row.purpose === 'handoff' ? row.purpose : null
    if (!session || other === null || name === undefined || !purpose) {
      continue
    }
    const chatId = rootOf(session)
    const bot = { kind: 'bot' as const, botId: other, name }
    if (row.side === 'asked') {
      const item = askerItemOf(row)
      const ask: ChatAsk = { to: bot, purpose, ...(item ? { item } : {}) }
      asks.set(chatId, [...(asks.get(chatId) ?? []), ask])
    } else if (typeof row.item !== 'string') {
      const request: ChatRequest = {
        messageId: String(row.message_id),
        ...(row.pending ? { canRoute: true } : {}),
        from: bot,
        purpose,
        subject: String(row.subject ?? '')
      }
      requests.set(chatId, [...(requests.get(chatId) ?? []), request])
    }
  }
  return { asks, requests }
}

/** The asker's own item: the one its turn was on, else the one whose mail that turn answered, else
 *  the one it named (which is the recipient's own when it named one of theirs). */
function askerItemOf(row: { own?: unknown; answers?: unknown; item?: unknown }): string | null {
  if (typeof row.own === 'string') {
    return row.own
  }
  return (
    itemUidOfRequest(typeof row.answers === 'string' ? row.answers : null) ??
    (typeof row.item === 'string' ? row.item : null)
  )
}

/** How long a task handed over keeps its link to the item it came from while both stay open. */
const HANDOFF_LINK_DAYS = 14

export type BotHandoffLinks = {
  /** Another bot's items made for each of this bot's items, newest first. */
  given: Map<string, { to: ChatBotCounterpart; uid: string }[]>
  /** The bot that handed over each of this bot's items. */
  received: Map<string, ChatBotCounterpart>
}

/** The items on both ends of what this bot and the host's other bots handed each other. An answer
 *  does not end a link: the work it made may go on after it. */
export function readBotHandoffLinks(
  db: OrchestrationDb,
  botId: string,
  names: ReadonlyMap<string, string>
): BotHandoffLinks {
  const others = JSON.stringify([...names.keys()].filter((id) => id !== botId))
  const columns = `r.message_id AS message_id, json_extract(r.record, '$.routedItem') AS routed,
      json_extract(r.record, '$.item') AS item, json_extract(r.record, '$.senderItem') AS own,
      json_extract(r.record, '$.answersRequest') AS answers, r.created_at AS at`
  const recent = `r.created_at >= datetime('now', ?3) AND r.purpose IN ('question', 'handoff')
      AND json_extract(r.record, '$.group') IS NULL`
  const rows = db.db
    .prepare(
      `SELECT 'given' AS side, r.to_bot_id AS other, ${columns} FROM bot_requests r
        WHERE r.from_bot_id = ?1 AND r.to_bot_id IN (SELECT value FROM json_each(?2)) AND ${recent}
       UNION ALL
       SELECT 'received', r.from_bot_id, ${columns} FROM bot_requests r
        WHERE r.to_bot_id = ?1 AND r.from_bot_id IN (SELECT value FROM json_each(?2)) AND ${recent}
       ORDER BY at DESC`
    )
    .all(botId, others, `-${HANDOFF_LINK_DAYS} days`)
  const given: BotHandoffLinks['given'] = new Map()
  const received: BotHandoffLinks['received'] = new Map()
  for (const row of rows) {
    const other = typeof row.other === 'string' ? row.other : null
    const name = other === null ? undefined : names.get(other)
    const uid =
      typeof row.routed === 'string' ? row.routed : itemUidOfRequest(String(row.message_id))
    if (other === null || name === undefined || !uid) {
      continue
    }
    const bot = { kind: 'bot' as const, botId: other, name }
    if (row.side === 'received') {
      if (!received.has(uid)) {
        received.set(uid, bot)
      }
      continue
    }
    const item = askerItemOf(row)
    const links = item ? (given.get(item) ?? []) : []
    if (item && item !== uid && !links.some((link) => link.uid === uid)) {
      given.set(item, [...links, { to: bot, uid }])
    }
  }
  return { given, received }
}

/** Each Dispatch with the ones it follows up on, read only for the Dispatches the tree shows. */
export function readDispatchLineage(
  db: OrchestrationDb,
  dispatchIds: readonly string[]
): (dispatchId: string) => readonly string[] {
  if (dispatchIds.length === 0) {
    return (dispatchId) => [dispatchId]
  }
  const chains = new Map<string, string[]>()
  for (const row of db.db
    .prepare(
      `WITH RECURSIVE up(id, ancestor, depth) AS (
         SELECT value, value, 0 FROM json_each(?)
         UNION ALL
         SELECT up.id, d.follow_up_of_dispatch_id, up.depth + 1
           FROM up JOIN dispatch_contexts d ON d.id = up.ancestor
          WHERE d.follow_up_of_dispatch_id IS NOT NULL AND up.depth < 32
       ) SELECT id, ancestor FROM up`
    )
    .all(JSON.stringify(dispatchIds))) {
    if (typeof row.id === 'string' && typeof row.ancestor === 'string') {
      chains.set(row.id, [...(chains.get(row.id) ?? []), row.ancestor])
    }
  }
  return (dispatchId) => chains.get(dispatchId) ?? [dispatchId]
}
