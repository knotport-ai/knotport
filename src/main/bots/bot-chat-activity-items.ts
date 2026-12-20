import type SyncDatabase from '../sqlite/sync-database'
import type { ChatTaskItem } from '../../shared/bots/bot-chat-tasks'
import { resolveBotItemOwnerActionFromQuestion } from '../../shared/bots/bot-item-owner-action'
import { botItemQuestionView } from '../../shared/bots/bot-item-ask'
import { botItemEventId } from '../../shared/bots/bot-items'
import { partialQuestionLines } from './bot-items-view-rows'
import { ITEM_DISPLAY_STATUS, text } from './bot-items-rows'

/** The bot's Needs you, In progress and Waiting items in sight, newest activity first, for its
 *  chats' task rows: open rows only, so a long history of closed items costs nothing. Each carries
 *  its ask's question count, its wait's note and the Dispatches it links. */
export function readBotChatActivityItems(db: SyncDatabase, botId: string, now: number) {
  const rows = db
    .prepare(
      `SELECT i.uid, i.number, i.chat_id, ${ITEM_DISPLAY_STATUS} AS status, i.title, i.question_event,
          (SELECT MAX(e.id) FROM item_events e WHERE e.item_uid=i.uid
            AND json_extract(e.data, '$.botMailId') IS NOT NULL) AS mail_event,
          (SELECT MAX(e.id) FROM item_events e WHERE e.item_uid=i.uid
            AND json_extract(e.actor, '$.kind') = 'bot'
            AND (e.kind = 'commented' OR
              (e.kind = 'status' AND json_extract(e.data, '$.to') = 'needs_you'))
            AND e.id > COALESCE((SELECT MAX(CAST(substr(json_extract(a.data, '$.answers'), 2) AS INTEGER))
              FROM item_events a WHERE a.item_uid=i.uid AND a.kind = 'commented'
              AND json_extract(a.actor, '$.kind') = 'owner'
              AND json_extract(a.actor, '$.person') IS NULL), 0)) AS owner_event,
          (SELECT json_array_length(e.data, '$.ask.questions') FROM item_events e
            WHERE e.id = i.question_event) AS questions,
          (SELECT e.data FROM item_events e
            WHERE e.id = i.question_event) AS question_data,
          (SELECT json_extract(e.data, '$.note') FROM item_events e
            WHERE e.id = i.wait_event) AS wait_note,
          CASE WHEN i.status = 'waiting' THEN
            (SELECT json_group_array(ref) FROM (
              SELECT ref FROM item_links WHERE item_uid = i.uid AND kind = 'automation'
              ORDER BY added_event, ref
            ))
          END AS wait_automations,
          (SELECT json_group_array(l.ref) FROM item_links l
            WHERE l.item_uid = i.uid AND l.kind = 'dispatch') AS dispatch_refs
        FROM items i
        WHERE i.owner_bot_id = ? AND i.status IN ('needs_you', 'working', 'waiting')
          AND (i.snoozed_until IS NULL OR i.snoozed_until <= ?)
        ORDER BY i.last_activity_at DESC, i.number DESC`
    )
    .all(botId, now)
  const pending = partialQuestionLines(
    db,
    rows.flatMap((row) =>
      typeof row.question_event === 'number' && Number(row.questions) > 1
        ? [row.question_event]
        : []
    )
  )
  return rows.map((row) => {
    const event = Number(row.question_event)
    const lines = pending.get(event)
    const refs: unknown = JSON.parse(String(row.dispatch_refs ?? '[]'))
    const waitAutomations: unknown = JSON.parse(String(row.wait_automations ?? '[]'))
    const status: ChatTaskItem['status'] =
      row.status === 'needs_you' || row.status === 'waiting' ? row.status : 'working'
    let ownerActionIntent: ChatTaskItem['ownerActionIntent']
    let ownerActionPrompt: ChatTaskItem['ownerActionPrompt']
    let ownerActionDelivery: ChatTaskItem['ownerActionDelivery']
    if (status === 'needs_you' && typeof row.question_data === 'string' && row.question_data) {
      try {
        const parsed: unknown = JSON.parse(row.question_data)
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const action = resolveBotItemOwnerActionFromQuestion(
            botItemQuestionView(
              botItemEventId(event),
              // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: parsed JSON object from item_events.data.
              parsed as Record<string, unknown>,
              lines
            )
          )
          if (action.intent) {
            ownerActionIntent = action.intent
          }
          if (action.detail) {
            ownerActionPrompt = action.detail
          }
          if (action.delivery) {
            ownerActionDelivery = true
          }
        }
      } catch {
        // Malformed legacy JSON falls back to the question count.
      }
    }
    return {
      uid: text(row, 'uid'),
      number: Number(row.number),
      chatId: text(row, 'chat_id'),
      status,
      title: text(row, 'title'),
      ...(row.mail_event ? { mailEvent: Number(row.mail_event) } : {}),
      ...(row.owner_event ? { ownerEvent: Number(row.owner_event) } : {}),
      ...(status === 'needs_you' && event
        ? {
            askId: botItemEventId(event),
            openLines:
              lines ??
              Array.from({ length: Math.max(1, Number(row.questions ?? 1)) }, (_, index) => index)
          }
        : {}),
      questions: lines?.length ?? Number(row.questions ?? 1),
      ...(ownerActionIntent ? { ownerActionIntent } : {}),
      ...(ownerActionPrompt ? { ownerActionPrompt } : {}),
      ...(ownerActionDelivery ? { ownerActionDelivery } : {}),
      waitText: typeof row.wait_note === 'string' && row.wait_note ? row.wait_note : null,
      ...(Array.isArray(waitAutomations) && waitAutomations.length > 0
        ? { waitAutomationRefs: waitAutomations.filter((ref) => typeof ref === 'string') }
        : {}),
      dispatchRefs: Array.isArray(refs) ? refs.filter((ref) => typeof ref === 'string') : []
    }
  })
}
