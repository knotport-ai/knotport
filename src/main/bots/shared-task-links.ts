import { botItemAnswer } from '../../shared/bots/bot-item-answer-lines'
import { botItemQuestionLine } from '../../shared/bots/bot-item-ask'
import { resolveBotItemOwnerActionFromEventData } from '../../shared/bots/bot-item-owner-action'
import { botItemQuestionPairing } from '../../shared/bots/bot-item-question-answers'
import {
  botItemEventId,
  isOpenBotItemStatus,
  type BotItemStatus
} from '../../shared/bots/bot-items'
import type { TaskEndpoint, TaskQuestionSnapshot } from '../../shared/bots/shared-task-approval'
import type SyncDatabase from '../sqlite/sync-database'
import { BotItemError } from './bot-item-error'
import { ITEM_DISPLAY_STATUS, eventRecordOf, eventViewOf, itemRecordOf } from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'

export type ResolveTaskLinksScope = {
  allowedBotIds: readonly string[]
  teammate?: { botId: string; accountId: string }
}

export type ResolvedTaskLinkRow = {
  uid: string
  number: number
  title: string
  status: BotItemStatus
  ownerBotId: string
}

export function isLocalOwnerTaskRecord(item: BotItemRecord): boolean {
  return item.actsForAccounts === null && item.assigneeKind === null && item.reassignEvent === null
}

export function taskEndpoint(item: BotItemRecord): TaskEndpoint {
  return {
    uid: item.uid,
    botId: item.ownerBotId,
    chatId: item.chatId,
    number: item.number,
    name: '',
    title: item.title
  }
}

export function chatOnlyEndpoint(botId: string, chatId: string): TaskEndpoint {
  return {
    uid: '',
    botId,
    chatId,
    number: 0,
    name: ''
  }
}

/**
 * Reads the canonical latest question on a local owner-only task.
 * Supports both structured `--ask` questions and plain `Needs you` comments,
 * while excluding external-thread asks (`askedInConversation`).
 */
export function latestTaskQuestion(
  db: SyncDatabase,
  item: BotItemRecord
): TaskQuestionSnapshot | undefined {
  if (!isLocalOwnerTaskRecord(item)) {
    return undefined
  }
  const askRow = db
    .prepare(
      `SELECT * FROM item_events WHERE item_uid = ? AND kind = 'commented'
         AND json_extract(data, '$.ask') IS NOT NULL
       ORDER BY id DESC LIMIT 1`
    )
    .get(item.uid)

  if (askRow) {
    const event = eventRecordOf(askRow)
    if (
      event.actor.kind !== 'bot' ||
      event.actor.botId !== item.ownerBotId ||
      event.data.askedInConversation
    ) {
      return undefined
    }
    const events = db
      .prepare(
        `SELECT * FROM item_events WHERE item_uid = ?
           AND (id >= ? OR (kind = 'commented' AND json_extract(data, '$.ask') IS NOT NULL))
         ORDER BY id`
      )
      .all(item.uid, event.id)
      .map((row) => eventViewOf(eventRecordOf(row)))
    const entry = botItemQuestionPairing({ status: item.status }, events).questions.get(
      botItemEventId(event.id)
    )
    if (!entry) {
      return undefined
    }
    const open = isOpenBotItemStatus(item.status)
    const { intent } = resolveBotItemOwnerActionFromEventData(event.data)
    return {
      event: event.id,
      eventId: botItemEventId(event.id),
      askedAt: event.createdAt,
      context: entry.shape.body,
      ...(intent ? { intent } : {}),
      waiting: open && entry.waiting,
      ended: !open ? 'closed' : entry.ended,
      lines: entry.shape.decisions.map((decision, index) => {
        const answer = entry.answers[index]
        const answerText = answer
          ? botItemAnswer(entry.shape, index, answer.data)?.words
          : undefined
        return {
          question: decision.question,
          options: decision.replies.map((reply) => ({
            label: reply.label,
            ...(reply.detail ? { detail: reply.detail } : {}),
            ...(reply.recommended ? { recommended: true } : {})
          })),
          ...(decision.multi ? { multi: true } : {}),
          answered: answer !== null && answer !== undefined,
          ...(answerText ? { answerText } : {})
        }
      })
    }
  }

  // Plain Needs you comment (no structured --ask): support reading while waiting or right after answered.
  const statusRow = db
    .prepare(
      `SELECT * FROM item_events WHERE item_uid = ? AND kind = 'status'
         AND json_extract(data, '$.to') = 'needs_you'
       ORDER BY id DESC LIMIT 1`
    )
    .get(item.uid)
  const plainCommentId =
    item.questionEvent ??
    (statusRow
      ? (() => {
          const statusEvent = eventRecordOf(statusRow)
          const commentRow = db
            .prepare(
              `SELECT id FROM item_events WHERE item_uid = ? AND kind = 'commented'
                 AND action = ? AND json_extract(actor, '$.kind') = 'bot'
               ORDER BY id DESC LIMIT 1`
            )
            .get(item.uid, statusEvent.action ?? statusEvent.id)
          return typeof commentRow?.id === 'number' ? commentRow.id : null
        })()
      : null)
  if (plainCommentId === null) {
    return undefined
  }
  const commentRow = db.prepare('SELECT * FROM item_events WHERE id = ?').get(plainCommentId)
  if (!commentRow) {
    return undefined
  }
  const event = eventRecordOf(commentRow)
  if (
    event.data.botMailId ||
    event.actor.kind !== 'bot' ||
    event.actor.botId !== item.ownerBotId ||
    event.data.askedInConversation
  ) {
    return undefined
  }
  const text = typeof event.data.text === 'string' ? event.data.text.trim() : ''
  if (!text) {
    return undefined
  }
  const answerRow = db
    .prepare(
      `SELECT * FROM item_events WHERE item_uid = ? AND id > ? AND kind = 'commented'
         AND json_extract(actor, '$.kind') = 'owner'
         AND json_extract(data, '$.plain') IS NOT 1
       ORDER BY id ASC LIMIT 1`
    )
    .get(item.uid, event.id)
  const answerEvent = answerRow ? eventRecordOf(answerRow) : null
  const answerText =
    answerEvent && typeof answerEvent.data.text === 'string'
      ? answerEvent.data.text.trim()
      : undefined
  const open = isOpenBotItemStatus(item.status)
  const waiting =
    open && item.status === 'needs_you' && item.questionEvent === event.id && !answerEvent
  const { intent, detail } = resolveBotItemOwnerActionFromEventData(event.data)
  return {
    event: event.id,
    eventId: botItemEventId(event.id),
    askedAt: event.createdAt,
    context: detail && detail !== text ? text : '',
    ...(intent ? { intent } : {}),
    waiting,
    ended: !open ? 'closed' : null,
    plainQuestion: true,
    lines: [
      {
        question: detail || botItemQuestionLine(text) || text,
        options: [],
        answered: answerEvent !== null,
        ...(answerText ? { answerText } : {})
      }
    ]
  }
}

/**
 * Resolves a batch of `item:<number>` targets against visibility rules.
 * Unknown, deleted, or inaccessible (other-user / out-of-scope) items return null.
 */
export function resolveTaskLinks(
  db: SyncDatabase,
  numbers: readonly number[],
  scope: ResolveTaskLinksScope
): Record<string, ResolvedTaskLinkRow | null> {
  const unique = [...new Set(numbers.filter((n) => Number.isSafeInteger(n) && n > 0))]
  const result: Record<string, ResolvedTaskLinkRow | null> = {}
  if (unique.length === 0) {
    return result
  }
  const allowed = new Set(scope.allowedBotIds)
  const rows = db
    .prepare(
      `SELECT *, ${ITEM_DISPLAY_STATUS} AS display_status FROM items WHERE number IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(unique))
    .map(itemRecordOf)
  const byNumber = new Map(rows.map((item) => [item.number, item]))
  for (const num of unique) {
    const item = byNumber.get(num)
    if (!item) {
      result[String(num)] = null
      continue
    }
    if (scope.teammate) {
      const visibleToTeammate =
        item.ownerBotId === scope.teammate.botId &&
        item.actsForAccounts !== null &&
        item.actsForAccounts.includes(scope.teammate.accountId)
      result[String(num)] = visibleToTeammate
        ? {
            uid: item.uid,
            number: item.number,
            title: item.title,
            status: item.status,
            ownerBotId: item.ownerBotId
          }
        : null
      continue
    }
    result[String(num)] = allowed.has(item.ownerBotId)
      ? {
          uid: item.uid,
          number: item.number,
          title: item.title,
          status: item.status,
          ownerBotId: item.ownerBotId
        }
      : null
  }
  return result
}

export function validateSharedQuestionAnswer(
  db: SyncDatabase,
  item: BotItemRecord,
  input: {
    expectedBotId: string
    event: number
    line: number
    option?: number
    text?: string
  }
): { kind: 'already_answered' } | { kind: 'answer'; text: string; plainQuestion: boolean } {
  if (item.ownerBotId !== input.expectedBotId || !isLocalOwnerTaskRecord(item)) {
    throw new BotItemError('not_found', 'This task is not available for shared answers.')
  }
  if (!isOpenBotItemStatus(item.status)) {
    throw new BotItemError('item_closed', `Item ${item.number} is closed.`)
  }
  const ask = latestTaskQuestion(db, item)
  if (!ask || ask.event !== input.event) {
    throw new BotItemError('item_changed', 'This question is no longer waiting for an answer.')
  }
  const line = ask.lines[input.line]
  if (!line) {
    throw new BotItemError('invalid_argument', 'Name one question line to answer.')
  }
  if (line.answered) {
    return { kind: 'already_answered' }
  }
  if (!ask.waiting) {
    throw new BotItemError('item_changed', 'This question is no longer waiting for an answer.')
  }
  let words: string
  if (input.option !== undefined) {
    const picked = line.options[input.option]
    if (!picked) {
      throw new BotItemError('invalid_argument', 'That option is not on this question.')
    }
    words = picked.label
  } else {
    words = input.text?.trim() ?? ''
    if (!words) {
      throw new BotItemError('invalid_argument', 'A reply needs text.')
    }
  }
  const answer = ask.lines.length > 1 ? `${botItemQuestionLine(line.question)} → ${words}` : words
  return { kind: 'answer', text: answer, plainQuestion: ask.plainQuestion === true }
}
