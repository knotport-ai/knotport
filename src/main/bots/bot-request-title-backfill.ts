import {
  formatKnotportSessionAddress,
  isKnotportSessionId
} from '../../shared/agent-session/identity/knotport-session-address'
import type { Bot } from '../../shared/bot-types'
import { botHomeRoots } from '../../shared/bots/bot-home-of'
import { clipAtWord } from '../../shared/text/surrogate-safe-text-slice'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { SetUserConversationName } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'
import { createChatKnotportSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-knotport-session-id'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { toSqliteUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import {
  botRequestChatTitle,
  botRequestSenderName,
  type BotRequestRecord
} from './bot-request-view'

/** A new chat's reservation precedes its acts-for stamp and creation, then its first mail
 *  commits. Older requests have no explicit new-chat flag. Never match later mail, a named
 *  destination in the send key, or a title on the strength of its prefix alone. */
const FIRST_REQUEST = `
  SELECT m.subject, m.from_handle, r.record
    FROM messages m
    JOIN bot_requests r ON r.message_id = m.id AND r.purpose = m.type
    JOIN bot_conversation_acts_for a ON a.session_id = ?2
   WHERE m.sequence = (SELECT min(sequence) FROM messages WHERE to_handle = ?1)
     AND r.to_bot_id = ?3 AND r.from_bot_id IS NOT r.to_bot_id
     AND r.purpose IN ('handoff', 'question')
     AND r.created_at <= a.created_at AND a.created_at <= ?4 AND ?4 <= m.created_at
     AND (r.send_key IS NULL OR CASE WHEN json_valid(r.send_key)
                                    THEN json_type(r.send_key, '$[4]') = 'null' END)
     AND CASE WHEN json_valid(r.record) THEN
       json_extract(r.record, '$.askers') = a.acts_for AND
       json_type(r.record, '$.fromBotId') IN ('text', 'null') AND
       json_extract(r.record, '$.fromBotId') IS r.from_bot_id AND
       json_extract(r.record, '$.toBotId') = r.to_bot_id AND
       json_extract(r.record, '$.group') IS NULL END`

/** Replay the old formatter only for comparison. Recover the full subject from the mail. */
function replacement(row: Record<string, unknown>, current: string): string | null {
  const { subject, from_handle: from, record } = row
  if (
    typeof subject !== 'string' ||
    !subject.trim() ||
    typeof from !== 'string' ||
    !from.trim() ||
    typeof record !== 'string'
  ) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FIRST_REQUEST checks the host-written request JSON and sender/recipient ids.
  const request = JSON.parse(record) as BotRequestRecord
  if (
    (request.fromBotName !== null && typeof request.fromBotName !== 'string') ||
    (request.fromBotId !== null && !request.fromBotName?.trim())
  ) {
    return null
  }
  const prefix = `${clipAtWord(botRequestSenderName(request, from), 40)}: `
  return current === prefix + clipAtWord(subject, 80 - prefix.length)
    ? botRequestChatTitle(subject)
    : null
}

/** Run once when both stores are available. Journal writes publish the refreshed tab title.
 *  The marker goes last so an interrupted pass can safely resume on the next installation. */
export async function backfillBotRequestTitles(
  host: {
    deps: {
      store: Pick<
        AgentSessionRecordStore,
        'readOnly' | 'listRecords' | 'listConversations' | 'latestClearedFrom'
      >
    }
    setUserConversationName: SetUserConversationName
  },
  bots: readonly Bot[],
  existingDb: () => OrchestrationDb | null
): Promise<void> {
  const store = host.deps.store
  if (store.readOnly || !bots.length) {
    return
  }
  const db = existingDb()?.db
  if (!db || db.prepare('SELECT 1 FROM bot_request_title_backfill').get()) {
    return
  }
  const first = db.prepare(FIRST_REQUEST)
  const rootOf = createChatKnotportSessionIdResolver({
    listRecords: store.listConversations,
    latestClearedFrom: store.latestClearedFrom
  })
  const workspaces = new Map<string, string>(
    bots.map((bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot.id])
  )
  const homes = new Set(
    bots.flatMap((bot) => [
      ...botHomeRoots(bot, rootOf).keys(),
      ...(bot.formerHomes ?? []).map((home) => rootOf(home.sessionId))
    ])
  )
  // Use the saved text, before display sanitization, and skip unreadable journal rows.
  for (const chat of store.listRecords()) {
    const { sessionId, conversationName: name } = chat
    const botId = workspaces.get(chat.location.workspaceId)
    if (
      !botId ||
      chat.conversationNameSource !== 'user' ||
      !name?.includes(': ') ||
      !isKnotportSessionId(sessionId) ||
      homes.has(rootOf(sessionId)) ||
      chat.forkedFrom
    ) {
      continue
    }
    const row = first.get(
      formatKnotportSessionAddress(sessionId),
      sessionId,
      botId,
      toSqliteUtcTimestamp(chat.createdAt)
    )
    const title = row && replacement(row, name)
    if (title && title !== name) {
      await host.setUserConversationName(sessionId, title, { kind: 'repair', expected: name })
    }
  }
  db.prepare('INSERT OR IGNORE INTO bot_request_title_backfill VALUES (1)').run()
}
