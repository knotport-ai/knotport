import { botItemEventId } from '../../../shared/bots/bot-items'
import { itemRecordOf } from '../../bots/bot-items-rows'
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
          const title = compactGatewayText(item.title, 160)
          const facts: GatewayFact[] = [
            {
              kind: 'task',
              task: {
                id,
                title,
                status: itemStatuses[item.status],
                botId: item.ownerBotId,
                createdAt: item.createdAt,
                ...(item.closedAt === null ? {} : { completedAt: item.closedAt })
              }
            }
          ]
          if (item.status === 'needs_you') {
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
