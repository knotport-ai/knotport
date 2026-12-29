import * as z from 'zod'
import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import {
  botItemEventId,
  isOpenBotItemStatus,
  parseBotItemEventId
} from '../../../shared/bots/bot-items'
import { botItemWaitingAsk, botItemAskLine } from '../../../shared/bots/bot-item-question-answers'
import { itemRecordOf, eventRecordOf, eventViewOf } from '../../bots/bot-items-rows'
import { compactGatewayText } from './gateway-compact-text'
import { readGoalBriefings } from './gateway-goal-briefings'
import { readGoalPlans } from './gateway-goal-plans'
import { readCarriedProposals } from './gateway-goal-proposals'
import { readGatewaySourceDatabase as readDatabase } from './gateway-source-database'
import type { GatewayFact } from './gateway-shadow-facts'

const deliveryEvent = z.object({ text: z.string() })

const itemStatuses = {
  planned: 'pending',
  working: 'running',
  waiting: 'blocked',
  needs_you: 'blocked',
  done: 'completed',
  canceled: 'cancelled'
} as const

/** A quiet delivery's own words, on one line. */
function deliverySummary(data: unknown): string {
  const event = deliveryEvent.safeParse(typeof data === 'string' ? JSON.parse(data) : null)
  return event.success ? compactGatewayText(visibleBotText(event.data.text), 240) : ''
}

/** Every item with what it asks, and the briefings whose proposals wait without one, with the plans
 *  waiting for their owner to confirm. An item's first
 *  question is its proposal's, when it carries one. */
export async function readGatewayBotItems(
  path: string,
  now: number,
  goalsPath: string
): Promise<GatewayFact[]> {
  const read = await readItemFacts(path, now)
  // After the items: a proposal is stored before its item exists, so none is missed here.
  const carried = await readCarriedProposals(goalsPath, [
    ...new Set(read.flatMap(({ firstAskOf }) => (firstAskOf === undefined ? [] : [firstAskOf])))
  ])
  const facts = read.map(({ fact, firstAskOf }) => {
    const held = firstAskOf === undefined ? undefined : carried.get(firstAskOf)
    if (!held || fact.kind !== 'attention' || fact.attention.kind !== 'decision') {
      return fact
    }
    const { target } = fact.attention
    if (target?.kind !== 'botItem' || target.botId !== held.botId) {
      return fact
    }
    return {
      ...fact,
      attention: {
        ...fact.attention,
        ...(held.proposal ? { proposal: held.proposal } : {}),
        // Nothing waits on the owner while its item closes. Still open, and no longer saying it is
        // quiet, it would ring a phone that is connected.
        ...(held.over ? { status: 'resolved' as const } : {})
      },
      ...(held.alerts ? {} : { alert: false as const })
    }
  })
  return [
    ...facts,
    ...(await readGoalBriefings(goalsPath, now)),
    ...(await readGoalPlans(goalsPath, now))
  ]
}

type ItemFact = { fact: GatewayFact; firstAskOf?: string }

async function readItemFacts(path: string, now: number): Promise<ItemFact[]> {
  return (
    (await readDatabase(path, (db) =>
      db
        .prepare(`SELECT i.*, attention.id AS attention_id, attention.created_at AS attention_at,
            delivery.id AS delivery_id, delivery.data AS delivery_data
          FROM items i
          LEFT JOIN item_events attention ON attention.id = CASE WHEN i.status = 'needs_you' THEN
            COALESCE(i.question_event, (
              SELECT e.id FROM item_events e WHERE e.item_uid = i.uid AND e.kind = 'status'
                AND json_valid(e.data) AND json_extract(e.data, '$.to') = 'needs_you'
              ORDER BY e.id DESC LIMIT 1
            )) END
          -- The delivery its bot closed it on, when that one asked nothing.
          LEFT JOIN item_events closing ON i.status = 'done' AND closing.id = (
            SELECT e.id FROM item_events e WHERE e.item_uid = i.uid AND e.kind = 'status'
            ORDER BY e.id DESC LIMIT 1)
          LEFT JOIN item_events delivery ON json_valid(closing.actor)
            AND json_extract(closing.actor, '$.kind') = 'bot'
            AND delivery.id = (
              SELECT e.id FROM item_events e WHERE e.item_uid = i.uid AND e.kind = 'commented'
                AND json_valid(e.data) AND (json_extract(e.data, '$.delivery') = 1
                  OR json_extract(e.data, '$.ask.delivery') = 1)
              ORDER BY e.id DESC LIMIT 1)
            AND json_extract(delivery.data, '$.delivery') = 1
          WHERE i.acts_for_accounts IS NULL`)
        .all()
        .flatMap((raw) => {
          const item = itemRecordOf(raw)
          const id = `bot-item:${item.uid}`
          const title =
            compactGatewayText(visibleBotText(item.title), 160) || `Item #${item.number}`
          const facts: ItemFact[] = []
          const tell = (fact: GatewayFact, firstAskOf?: string): void => {
            facts.push({ fact, ...(firstAskOf === undefined ? {} : { firstAskOf }) })
          }
          tell({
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
          })
          if (raw.delivery_id !== null && raw.delivery_id !== undefined) {
            tell({
              kind: 'attention',
              attention: {
                kind: 'information',
                id: `bot-item-delivery:${item.uid}:${String(raw.delivery_id)}`,
                taskId: id,
                outcome: 'completed',
                summary: deliverySummary(raw.delivery_data) || title,
                occurredAt: item.closedAt ?? item.lastActivityAt
              }
            })
          }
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
            const first = events.find(({ data }) => data.ask !== undefined)
            for (const [index, answer] of ask.answers.entries()) {
              if (answer !== null) {
                continue
              }
              const line = botItemAskLine(ask.askId, ask.shape, index)
              tell(
                {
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
                },
                first?.id === ask.askId ? item.uid : undefined
              )
            }
          } else if (item.status === 'needs_you') {
            tell({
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
