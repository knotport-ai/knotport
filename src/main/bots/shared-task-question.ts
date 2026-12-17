import { botItemAnswer } from '../../shared/bots/bot-item-answer-lines'
import { botItemQuestionLine } from '../../shared/bots/bot-item-ask'
import { resolveBotItemOwnerActionFromEventData } from '../../shared/bots/bot-item-owner-action'
import { botItemQuestionPairing } from '../../shared/bots/bot-item-question-answers'
import { extractBotItemReferenceNumbers } from '../../shared/bots/bot-item-references'
import {
  botItemEventId,
  isOpenBotItemStatus,
  type BotItemStatus
} from '../../shared/bots/bot-items'
import type {
  SharedTaskView,
  TaskEndpoint,
  TaskQuestionSnapshot
} from '../../shared/bots/shared-task-approval'
import type SyncDatabase from '../sqlite/sync-database'
import { BotItemError } from './bot-item-error'
import { ITEM_DISPLAY_STATUS, eventRecordOf, eventViewOf, itemRecordOf } from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'

export type SharedTaskHandoffSeed = {
  originUid: string
  mirrorBotId: string
  mirrorChatId: string
  mirrorUid?: string
}

export type SharedTaskViewsQuery = {
  localOwnerBotIds: readonly string[]
  handoffs: readonly SharedTaskHandoffSeed[]
  referencedNumbers?: readonly number[]
  coordinatorChat?: { botId: string; chatId: string }
}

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

function taskEndpoint(item: BotItemRecord): TaskEndpoint {
  return {
    uid: item.uid,
    botId: item.ownerBotId,
    chatId: item.chatId,
    number: item.number,
    name: '',
    title: item.title
  }
}

function chatOnlyEndpoint(botId: string, chatId: string): TaskEndpoint {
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

function activeOpenTaskInChat(
  openByBotChat: Map<string, BotItemRecord[]>,
  botId: string,
  chatId: string
): BotItemRecord | undefined {
  const items = openByBotChat.get(`${botId}\u0000${chatId}`)
  return items?.length === 1 ? items[0] : undefined
}

/**
 * Discovers live cross-bot mirrored requests across local owner-only bots from:
 * 1. Host-verified handoffs (`bot_requests.routedItem`)
 * 2. Tasks created for another bot (`items.made_by`)
 * 3. Bot-authored `[title](item:<n>)` references inside open tasks (never owner/quoted text)
 * 4. Optional `referencedNumbers` in an open coordinator chat
 */
export function readSharedTaskViews(
  db: SyncDatabase,
  query: SharedTaskViewsQuery
): SharedTaskView[] {
  const allowed = new Set(query.localOwnerBotIds)
  if (allowed.size < 2) {
    return []
  }

  const openRows = db
    .prepare(
      `SELECT *, ${ITEM_DISPLAY_STATUS} AS display_status FROM items
       WHERE status IN ('planned', 'working', 'waiting', 'needs_you')
         AND acts_for_accounts IS NULL
         AND assignee_kind IS NULL
         AND reassign_event IS NULL
         AND owner_bot_id IN (SELECT value FROM json_each(?))
       ORDER BY last_activity_at DESC, number DESC`
    )
    .all(JSON.stringify([...allowed]))
    .map(itemRecordOf)

  const openByUid = new Map<string, BotItemRecord>()
  const openByNumber = new Map<number, BotItemRecord>()
  const openByBotChat = new Map<string, BotItemRecord[]>()
  for (const item of openRows) {
    openByUid.set(item.uid, item)
    openByNumber.set(item.number, item)
    const key = `${item.ownerBotId}\u0000${item.chatId}`
    const bucket = openByBotChat.get(key)
    if (bucket) {
      bucket.push(item)
    } else {
      openByBotChat.set(key, [item])
    }
  }

  const questionCache = new Map<string, TaskQuestionSnapshot | undefined>()
  const getQuestion = (item: BotItemRecord): TaskQuestionSnapshot | undefined => {
    if (!questionCache.has(item.uid)) {
      questionCache.set(item.uid, latestTaskQuestion(db, item))
    }
    return questionCache.get(item.uid)
  }

  const views = new Map<string, SharedTaskView>()
  const addView = (
    kind: SharedTaskView['kind'],
    origin: BotItemRecord,
    mirror: TaskEndpoint
  ): void => {
    if (origin.ownerBotId === mirror.botId) {
      return
    }
    const id = mirror.uid
      ? `task:${origin.uid}:${mirror.uid}`
      : `chat:${origin.uid}:${mirror.botId}:${mirror.chatId}`
    if (views.has(id)) {
      return
    }
    const question = getQuestion(origin)
    // References without a question don't need a mirror card (markdown link already navigates).
    if (kind === 'reference' && !question) {
      return
    }
    views.set(id, {
      id,
      kind,
      origin: taskEndpoint(origin),
      mirror,
      ...(question ? { question } : {})
    })
  }

  // 1. Host-verified handoffs from orchestration bot_requests
  for (const handoff of query.handoffs) {
    if (!allowed.has(handoff.mirrorBotId)) {
      continue
    }
    const origin = openByUid.get(handoff.originUid)
    if (!origin || origin.ownerBotId === handoff.mirrorBotId) {
      continue
    }
    const mirrorItem = handoff.mirrorUid
      ? openByUid.get(handoff.mirrorUid)
      : activeOpenTaskInChat(openByBotChat, handoff.mirrorBotId, handoff.mirrorChatId)
    if (
      mirrorItem &&
      mirrorItem.ownerBotId === handoff.mirrorBotId &&
      mirrorItem.chatId === handoff.mirrorChatId
    ) {
      addView('handoff', origin, taskEndpoint(mirrorItem))
    } else {
      addView('handoff', origin, chatOnlyEndpoint(handoff.mirrorBotId, handoff.mirrorChatId))
    }
  }

  // 2. Tasks explicitly created by another local owner bot (`bot item add --for`)
  for (const origin of openRows) {
    const maker = origin.madeBy
    if (!maker || maker.botId === origin.ownerBotId || !allowed.has(maker.botId)) {
      continue
    }
    const mirrorItem = activeOpenTaskInChat(openByBotChat, maker.botId, maker.chatId)
    if (mirrorItem) {
      addView('handoff', origin, taskEndpoint(mirrorItem))
    } else {
      addView('handoff', origin, chatOnlyEndpoint(maker.botId, maker.chatId))
    }
  }

  // 3. Bot-authored `[title](item:<n>)` links inside open tasks (description or bot comments only)
  const openUids = openRows.map((item) => item.uid)
  const botCommentsByItem = new Map<string, string[]>()
  if (openUids.length > 0) {
    const commentRows = db
      .prepare(
        `SELECT item_uid, actor, json_extract(data, '$.text') AS text
         FROM item_events
         WHERE item_uid IN (SELECT value FROM json_each(?))
           AND kind = 'commented'
           AND json_extract(actor, '$.kind') = 'bot'
           AND instr(COALESCE(json_extract(data, '$.text'), ''), 'item:') > 0`
      )
      .all(JSON.stringify(openUids))
    for (const row of commentRows) {
      const uid = String(row.item_uid)
      const mirror = openByUid.get(uid)
      if (!mirror) {
        continue
      }
      let actorBotId: string | undefined
      try {
        const parsed: unknown = JSON.parse(String(row.actor))
        if (typeof parsed === 'object' && parsed !== null && 'botId' in parsed) {
          actorBotId = typeof parsed.botId === 'string' ? parsed.botId : undefined
        }
      } catch {
        continue
      }
      // Strictly authored by the mirroring task's own bot (never quoted owner/third-party comments).
      if (actorBotId !== mirror.ownerBotId) {
        continue
      }
      const text = typeof row.text === 'string' ? row.text : ''
      if (!text) {
        continue
      }
      const list = botCommentsByItem.get(uid)
      if (list) {
        list.push(text)
      } else {
        botCommentsByItem.set(uid, [text])
      }
    }
  }

  for (const mirror of openRows) {
    const texts = [
      ...(mirror.description ? [mirror.description] : []),
      ...(botCommentsByItem.get(mirror.uid) ?? [])
    ]
    for (const text of texts) {
      for (const number of extractBotItemReferenceNumbers(text)) {
        const origin = openByNumber.get(number)
        if (origin && origin.ownerBotId !== mirror.ownerBotId) {
          addView('reference', origin, taskEndpoint(mirror))
        }
      }
    }
  }

  // 4. Bot-authored `[title](item:<n>)` links referenced in an active coordinator chat
  if (
    query.coordinatorChat &&
    allowed.has(query.coordinatorChat.botId) &&
    query.referencedNumbers?.length
  ) {
    for (const number of query.referencedNumbers) {
      const origin = openByNumber.get(number)
      if (origin && origin.ownerBotId !== query.coordinatorChat.botId) {
        addView(
          'reference',
          origin,
          chatOnlyEndpoint(query.coordinatorChat.botId, query.coordinatorChat.chatId)
        )
      }
    }
  }

  return [...views.values()]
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
