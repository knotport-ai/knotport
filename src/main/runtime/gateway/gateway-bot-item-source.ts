import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import {
  botItemEventId,
  isOpenBotItemStatus,
  parseBotItemEventId
} from '../../../shared/bots/bot-items'
import { botItemWaitingAsk, botItemAskLine } from '../../../shared/bots/bot-item-question-answers'
import { itemRecordOf, eventRecordOf, eventViewOf } from '../../bots/bot-items-rows'
import { compactGatewayText } from './gateway-compact-text'
import { readGatewaySourceDatabase as readDatabase } from './gateway-source-database'
import type { GatewayFact } from './gateway-shadow-store'

const itemStatuses = {
  planned: 'pending',
  working: 'running',
  waiting: 'blocked',
  needs_you: 'blocked',
  done: 'completed',
  canceled: 'cancelled'
} as const

export async function readGatewayBotItems(path: string, now: number): Promise<GatewayFact[]> {
  return (
    (await readDatabase(path, (db) =>
      db
        .prepare(`SELECT i.*, attention.id AS attention_id, attention.created_at AS attention_at
          FROM items i
          LEFT JOIN item_events attention ON attention.id = CASE WHEN i.status = 'needs_you' THEN
            COALESCE(i.question_event, (
              SELECT e.id FROM item_events e WHERE e.item_uid = i.uid AND e.kind = 'status'
                AND json_valid(e.data) AND json_extract(e.data, '$.to') = 'needs_you'
              ORDER BY e.id DESC LIMIT 1
            )) END
          WHERE i.acts_for_accounts IS NULL`)
        .all()
        .flatMap((raw) => {
          const item = itemRecordOf(raw)
          const id = `bot-item:${item.uid}`
          const title =
            compactGatewayText(visibleBotText(item.title), 160) || `Item #${item.number}`
          const facts: GatewayFact[] = [
            {
              kind: 'task',
              task: {
                id,
                title,
                status: itemStatuses[item.status],
                itemStatus: item.status,
                itemVersion: item.version,
                number: item.number,
                botId: item.ownerBotId,
                createdAt: item.createdAt,
                ...(item.closedAt === null ? {} : { completedAt: item.closedAt })
              }
            }
          ]
          // Older hosts moved items to working on the first answer. The event history still owns the
          // remaining lines, including targeted answers, skips and replacement questions.
          const events = isOpenBotItemStatus(item.status)
            ? db
                .prepare(
                  "SELECT * FROM item_events WHERE item_uid = ? AND kind IN ('status', 'commented') ORDER BY id"
                )
                .all(item.uid)
                .map((row) => eventViewOf(eventRecordOf(row)))
            : []
          const ask = botItemWaitingAsk(item, events)
          if (ask) {
            const at = events.find((event) => event.id === ask.askId)?.at ?? item.createdAt
            for (const [index, answer] of ask.answers.entries()) {
              if (answer !== null) {
                continue
              }
              const line = botItemAskLine(ask.askId, ask.shape, index)
              facts.push({
                kind: 'attention',
                attention: {
                  kind: 'decision',
                  id: `bot-item-attention:${item.uid}:${parseBotItemEventId(ask.askId)}:line:${index}`,
                  taskId: id,
                  decisionType: 'needsYou',
                  status:
                    item.snoozedUntil !== null && item.snoozedUntil > now ? 'snoozed' : 'open',
                  summary: compactGatewayText(visibleBotText(line.line), 240) || title,
                  occurredAt: at,
                  sourceRevision: line.id,
                  target: {
                    kind: 'botItem',
                    botId: item.ownerBotId,
                    itemUid: item.uid,
                    questionId: ask.askId,
                    questionLine: index
                  }
                }
              })
            }
          } else if (item.status === 'needs_you') {
            facts.push({
              kind: 'attention',
              attention: {
                kind: 'decision',
                id: `bot-item-attention:${item.uid}:${String(raw.attention_id ?? 'created')}`,
                taskId: id,
                decisionType: 'needsYou',
                status:
                  item.snoozedUntil !== null && item.snoozedUntil > now
                    ? 'snoozed'
                    : item.questionEvent === null
                      ? 'unavailable'
                      : 'open',
                summary: title,
                occurredAt: Number(raw.attention_at ?? item.createdAt),
                sourceRevision: String(item.version),
                ...(item.questionEvent === null
                  ? {}
                  : {
                      target: {
                        kind: 'botItem',
                        botId: item.ownerBotId,
                        itemUid: item.uid,
                        questionId: botItemEventId(item.questionEvent)
                      }
                    })
              }
            })
          }
          return facts
        })
    )) ?? []
  )
}
