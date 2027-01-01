// Alerts this computer sent before it kept count of them, worked out from what it recorded for other
// reasons: a first idea of the owner's days, for the settings preview. Times, ids and kinds only, as in
// rhythm-sources.ts. Runs in the bots DB worker.
//
// It is an estimate, for nothing kept what the alerts of that time were:
// - Too many: every message counts, though one in a muted chat, one the owner read as it came or on
//   another device, and one that came together with others alerted nobody by itself.
// - Too few: what was deleted since, or never reached this computer, is not there. Agents' own alerts and
//   approvals left no trace that can be read here.
// - Goals count by the quiet hours and wishes they have now, whatever these were then.
// It decides nothing: only that preview and the offline replay read it, and within two weeks what was
// really counted has taken its place.
import type SyncDatabase from '../sqlite/sync-database'
import type { PastAlert } from '../../shared/attention/attention-replay'
import { BLOCKING_OF } from '../../shared/attention/attention-router'
import { RecentAsks, threadOf, type ChatTurn } from '../../shared/attention/owner-asked'
import { BotQuietHours, readGoalQuietHours } from './bot-quiet-hours'
import { readSource, type RhythmSourceFiles } from './rhythm-sources'

export type AlertSpan = { since: number; until: number }

/** How long before the span a chat is read, for what the first messages in it may answer. */
const ASKED_BEFORE_MS = 60 * 60_000

const timeOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null)

/** What the goals say of the alerts of their bots. */
type GoalRules = {
  /** Until when that bot kept to its own hours at that moment, by the hours it has now. */
  quietUntil: (botId: unknown, at: number) => number | null
  /** Items that put an urgent proposal to the owner, who wants to hear of these at any hour. */
  askedFor: ReadonlySet<string>
}

const URGENT_AND_WANTED = `proposal.urgency = 'urgent' AND EXISTS (
  SELECT 1 FROM goals WHERE goals.id = proposal.goal_id
     AND json_extract(goals.cadence, '$.urgentDuringQuiet') = 1)`

const NO_RULES: GoalRules = { quietUntil: () => null, askedFor: new Set() }

function goalRules(goals: SyncDatabase, timeZone: string): GoalRules {
  const quiet = new BotQuietHours(readGoalQuietHours(goals))
  const items = goals
    .prepare(
      `SELECT DISTINCT item_uid FROM goal_proposals AS proposal
        WHERE item_uid IS NOT NULL AND ${URGENT_AND_WANTED}`
    )
    .all()
  return {
    quietUntil: (botId, at) => quiet.until(String(botId), at, timeZone),
    askedFor: new Set(items.map(({ item_uid }) => String(item_uid)))
  }
}

/** Every question a bot asked on an item, with when its owner first reacted. */
function questions(db: SyncDatabase, { since, until }: AlertSpan, rules: GoalRules): PastAlert[] {
  return db
    .prepare(
      `SELECT asked.created_at AS at, asked.item_uid, items.owner_bot_id, (
          SELECT MIN(answer.created_at) FROM item_events AS answer
           WHERE answer.item_uid = asked.item_uid AND answer.id > asked.id
             AND json_extract(answer.actor, '$.kind') = 'owner') AS answered_at,
          NOT EXISTS (SELECT 1 FROM item_events AS earlier
           WHERE earlier.item_uid = asked.item_uid AND earlier.id < asked.id
             AND earlier.kind = 'status'
             AND json_extract(earlier.data, '$.to') = 'needs_you') AS first
         FROM item_events AS asked LEFT JOIN items ON items.uid = asked.item_uid
        WHERE asked.kind = 'status' AND asked.created_at >= ? AND asked.created_at < ?
          AND json_extract(asked.data, '$.to') = 'needs_you'
          AND json_extract(asked.actor, '$.kind') <> 'owner'
        ORDER BY asked.id`
    )
    .all(since, until)
    .map((row) => ({
      at: Number(row.at),
      category: 'questions' as const,
      blocking: BLOCKING_OF.questions,
      // Only the proposal itself is urgent, not what its item asks later on.
      ownerAsked: row.first === 1 && rules.askedFor.has(String(row.item_uid)),
      quietUntil: rules.quietUntil(row.owner_bot_id, Number(row.at)),
      answeredAt: timeOrNull(row.answered_at)
    }))
}

function briefings(db: SyncDatabase, { since, until }: AlertSpan, rules: GoalRules): PastAlert[] {
  return db
    .prepare(
      `SELECT delivered_at AS at, bot_id, EXISTS (
          SELECT 1 FROM goal_proposals AS proposal
           WHERE proposal.rollup_id = goal_rollups.id AND ${URGENT_AND_WANTED}) AS asked_for
         FROM goal_rollups
        WHERE alerts = 1 AND delivered_at >= ? AND delivered_at < ? ORDER BY delivered_at`
    )
    .all(since, until)
    .map((row) => ({
      at: Number(row.at),
      category: 'briefings' as const,
      blocking: BLOCKING_OF.briefings,
      ownerAsked: row.asked_for === 1,
      quietUntil: rules.quietUntil(row.bot_id, Number(row.at))
    }))
}

const WRITTEN_AT = `CAST(strftime('%s', created_at) AS INTEGER) * 1000`

/** What people and bots wrote in chats, as far as it takes to tell who answered whom. Of all that a message
 *  carries, only the ids it names are read, and whether it alerts at all. */
const CHAT_TURNS = `
  SELECT ${WRITTEN_AT} AS at, conv_id, client_id, server_id, server_seq, sender, sender_kind,
      sender_bot_id, reply_to_message_id AS reply_to,
      COALESCE(json_extract(about, '$.quote.message_id'), json_extract(about, '$.quote.messageId'))
        AS quoted,
      json_extract(about, '$.thread.id') AS thread,
      COALESCE(json_extract(about, '$.threadId'), json_extract(about, '$.thread_id')) AS flat_thread,
      json_extract(about, '$.discussion_id') AS discussion,
      (SELECT json_group_array(
            COALESCE(json_extract(who.value, '$.botId'), json_extract(who.value, '$.bot_id')))
         FROM json_each(named) AS who
        WHERE who.type = 'object' AND json_extract(who.value, '$.kind') = 'bot') AS asks,
      kind IN ('event', 'bot_invite_request')
        OR json_extract(about, '$.event') IS 'bot_invite_requested'
        OR json_extract(about, '$.discussion_id') IS NOT NULL
        OR json_extract(about, '$.exclude_from_unread') IS 1 AS silent
    FROM (SELECT conv_id, client_id, server_id, server_seq, sender, sender_kind, sender_bot_id,
        reply_to_message_id, kind, created_at,
        CASE WHEN json_valid(metadata_json) THEN metadata_json END AS about,
        CASE WHEN json_valid(mentions_json) THEN mentions_json END AS named FROM message)
   WHERE sender_kind IN ('person', 'bot') AND server_seq IS NOT NULL
     AND ${WRITTEN_AT} BETWEEN ? AND ? - 1
   ORDER BY at, server_seq`

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function turnOf(row: Record<string, unknown>): ChatTurn {
  return {
    clientId: String(row.client_id),
    serverId: textOrNull(row.server_id),
    conversationId: String(row.conv_id),
    threadId: threadOf({
      thread: { id: row.thread },
      threadId: row.flat_thread,
      discussion_id: row.discussion
    }),
    sequence: Number(row.server_seq),
    at: Number(row.at),
    senderKind: row.sender_kind === 'bot' ? 'bot' : 'person',
    accountId: String(row.sender),
    botId: textOrNull(row.sender_bot_id),
    asks: JSON.parse(String(row.asks)),
    answers: textOrNull(row.reply_to) ?? textOrNull(row.quoted)
  }
}

/** What came in chats from others and from bots, by the same rule as what comes now. */
function chatMessages(db: SyncDatabase, span: AlertSpan, accountId: string): PastAlert[] {
  const asks = new RecentAsks(accountId)
  const alerts: PastAlert[] = []
  for (const row of db.prepare(CHAT_TURNS).all(span.since - ASKED_BEFORE_MS, span.until)) {
    const turn = turnOf(row)
    asks.note([turn])
    const isOwn = turn.senderKind === 'person' && turn.accountId === accountId
    if (turn.at >= span.since && !isOwn && row.silent !== 1) {
      alerts.push({
        at: turn.at,
        category: 'people',
        blocking: BLOCKING_OF.people,
        ownerAsked: asks.answers(turn)
      })
    }
  }
  return alerts
}

/** What this read, or null when it could not be. */
function attempt<T>(read: () => T | null): T | null {
  try {
    return read()
  } catch {
    console.warn('[attention] past alerts could not be read from one of their sources')
    return null
  }
}

export function readAlertHistory(
  files: Pick<RhythmSourceFiles, 'items' | 'people'>,
  goals: SyncDatabase | null,
  span: AlertSpan,
  timeZone: string
): PastAlert[] {
  const { people } = files
  const rules = attempt(() => goals && goalRules(goals, timeZone)) ?? NO_RULES
  const reads = [
    () => readSource(files.items, (db) => questions(db, span, rules)),
    () => goals && briefings(goals, span, rules),
    () => people && readSource(people.path, (db) => chatMessages(db, span, people.accountId))
  ]
  return reads.flatMap((read) => attempt(read) ?? []).toSorted((a, b) => a.at - b.at)
}
